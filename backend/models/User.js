const db = require('../config/db');
const bcrypt = require('bcryptjs');

// A fixed bcrypt hash used for timing-safe "user not found" responses.
// Pre-computed once at startup — takes the same time as a real compare
// so attackers cannot enumerate valid emails via response timing.
const BCRYPT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync('__dummy_password_never_matches__', BCRYPT_ROUNDS);

class User {
  // Create a new user (for registration)
  static async create(userData) {
    const { name, email, password, role = 'clinical_staff', email_verified = false, username = null } = userData;
    // Hash password with a strong cost factor (12 rounds ≈ 200–400 ms)
    const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const query = `
      INSERT INTO users (name, username, email, password_hash, role, email_verified)
      VALUES (?, ?, ?, ?, ?, ?)
    `;
    const values = [name, username || null, email, password_hash, role, !!email_verified];
    const [result] = await db.execute(query, values);
    return result.insertId;
  }

  // Find user by email
  static async findByEmail(email) {
    const query = 'SELECT * FROM users WHERE email = ?';
    const [rows] = await db.execute(query, [email]);
    return rows[0];
  }

  // Find user by username
  static async findByUsername(username) {
    const query = 'SELECT * FROM users WHERE username = ?';
    const [rows] = await db.execute(query, [username]);
    return rows[0];
  }

  // Find user by email OR username (for login)
  static async findByEmailOrUsername(identifier) {
    const query = 'SELECT * FROM users WHERE email = ? OR username = ?';
    const [rows] = await db.execute(query, [identifier, identifier]);
    return rows[0];
  }

  // Find user by ID
  static async findById(id) {
    const query = 'SELECT * FROM users WHERE id = ?';
    const [rows] = await db.execute(query, [id]);
    return rows[0];
  }

  // Find all users (without password_hash)
  static async findAll() {
    const query = 'SELECT id, name, username, email, role, email_verified, can_sign_clinical, last_seen_at, allowed_modules, locked_until, created_at, updated_at FROM users ORDER BY created_at DESC';
    const [rows] = await db.execute(query);
    return rows;
  }

  // People who may sign clinical entries: consultants and the owner midwife,
  // plus any account explicitly granted the sign flag.
  static async listClinicalStaff() {
    const [rows] = await db.execute(
      "SELECT id, name, role FROM users WHERE role IN ('clinical_consultant', 'midwife_staff') OR can_sign_clinical = TRUE ORDER BY role, name",
      []
    );
    return rows;
  }

  // Every clinic staff account — used where any staff member may be picked
  // (e.g. consent witness), as opposed to the clinical-only signing list.
  static async listClinicStaff() {
    const [rows] = await db.execute(
      "SELECT id, name, role FROM users WHERE role NOT IN ('it_staff', 'philhealth_it') ORDER BY name",
      []
    );
    return rows;
  }

  // Count users
  static async count() {
    const query = 'SELECT COUNT(*) AS total FROM users';
    const [rows] = await db.execute(query);
    return rows[0].total;
  }

  // Compare password for login
  static async comparePassword(password, password_hash) {
    return bcrypt.compare(password, password_hash);
  }

  /**
   * Run a bcrypt compare against a dummy hash so that "user not found" responses
   * take the same wall-clock time as a real failed login, preventing user enumeration
   * via timing side-channel.
   */
  static async dummyCompare() {
    await bcrypt.compare('__probe__', DUMMY_HASH);
  }

  /**
   * Increment the failed login counter for a user.
   * If the threshold is reached, set locked_until to now + lockoutMinutes.
   */
  static async incrementFailedLogin(id, maxAttempts, lockoutMinutes) {
    const query = `
      UPDATE users
      SET failed_login_attempts = failed_login_attempts + 1,
          locked_until = CASE
            WHEN failed_login_attempts + 1 >= ? THEN NOW() + make_interval(mins => ?)
            ELSE locked_until
          END
      WHERE id = ?
    `;
    await db.execute(query, [maxAttempts, lockoutMinutes, id]);
  }

  /**
   * Reset the failed login counter and clear any lockout after a successful login.
   */
  static async resetFailedLogin(id) {
    const query = 'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?';
    await db.execute(query, [id]);
  }

  /**
   * Record that a logged-in user just used the app. Writes at most once per
   * 90 seconds per user so normal API traffic stays cheap while the
   * Manage Users "Active now" state stays fresh at minute granularity.
   */
  static async touchLastSeen(id) {
    await db.execute(
      `UPDATE users SET last_seen_at = NOW()
       WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '90 seconds')`,
      [id]
    );
  }

  // Update user (e.g., name, email, role, username, or password)
  static async update(id, userData) {
    const { name, email, role, username } = userData;

    if (typeof userData.can_sign_clinical === 'boolean') {
      await db.execute('UPDATE users SET can_sign_clinical = ? WHERE id = ?', [userData.can_sign_clinical, id]);
    }

    // Per-account module access for admin accounts (null = unrestricted).
    if ('allowed_modules' in userData) {
      const mods = userData.allowed_modules;
      await db.execute('UPDATE users SET allowed_modules = ?::jsonb WHERE id = ?',
        [mods && typeof mods === 'object' ? JSON.stringify(mods) : null, id]);
    }

    if (userData.password) {
      const password_hash = await bcrypt.hash(userData.password, BCRYPT_ROUNDS);
      const query =
        'UPDATE users SET name = ?, username = ?, email = ?, password_hash = ?, role = ? WHERE id = ?';
      const values = [name ?? null, username ?? null, email ?? null, password_hash, role ?? null, id];
      const [result] = await db.execute(query, values);
      return result.affectedRows > 0;
    }

    const query = 'UPDATE users SET name = ?, username = ?, email = ?, role = ? WHERE id = ?';
    const values = [name ?? null, username ?? null, email ?? null, role ?? null, id];
    const [result] = await db.execute(query, values);
    return result.affectedRows > 0;
  }

  // Delete user by ID
  static async delete(id) {
    const query = 'DELETE FROM users WHERE id = ?';
    const [result] = await db.execute(query, [id]);
    return result.affectedRows > 0;
  }

  // ── OTP / email verification ────────────────────────────────────────────────

  /**
   * Store a hashed OTP for a user with its expiry and purpose.
   * Resets the attempt counter.
   */
  static async setOtp(id, { hash, expiresAt, purpose }) {
    const query = `
      UPDATE users
      SET otp_code_hash = ?, otp_expires_at = ?, otp_purpose = ?, otp_attempts = 0
      WHERE id = ?
    `;
    await db.execute(query, [hash, expiresAt, purpose, id]);
  }

  /** Clear any pending OTP for a user (after success or invalidation). */
  static async clearOtp(id) {
    const query = `
      UPDATE users
      SET otp_code_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0
      WHERE id = ?
    `;
    await db.execute(query, [id]);
  }

  /** Increment the OTP guess counter; returns the new count. */
  static async incrementOtpAttempts(id) {
    await db.execute('UPDATE users SET otp_attempts = otp_attempts + 1 WHERE id = ?', [id]);
    const [rows] = await db.execute('SELECT otp_attempts FROM users WHERE id = ?', [id]);
    return rows[0]?.otp_attempts ?? 0;
  }

  /** Mark a user's email as verified and clear any pending OTP. */
  static async markEmailVerified(id) {
    const query = `
      UPDATE users
      SET email_verified = TRUE,
          otp_code_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0
      WHERE id = ?
    `;
    await db.execute(query, [id]);
  }

  /** Set a new password by user id (used by the reset-password flow). */
  static async setPassword(id, password) {
    const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const query = `
      UPDATE users
      SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL,
          otp_code_hash = NULL, otp_expires_at = NULL, otp_purpose = NULL, otp_attempts = 0
      WHERE id = ?
    `;
    const [result] = await db.execute(query, [password_hash, id]);
    return result.affectedRows > 0;
  }

  // ── OAuth (Social Login) ───────────────────────────────────────────────────

  /** Find user by Google ID */
  static async findByGoogleId(googleId) {
    const query = 'SELECT * FROM users WHERE google_id = ?';
    const [rows] = await db.execute(query, [googleId]);
    return rows[0];
  }

  /** Find user by Apple ID */
  static async findByAppleId(appleId) {
    const query = 'SELECT * FROM users WHERE apple_id = ?';
    const [rows] = await db.execute(query, [appleId]);
    return rows[0];
  }

  /**
   * Create a user from OAuth profile. No password is set.
   * email_verified is set to TRUE because the OAuth provider already verified it.
   */
  static async createFromOAuth({ name, email, googleId, appleId, role = 'clinical_staff' }) {
    const query = `
      INSERT INTO users (name, email, role, email_verified, google_id, apple_id)
      VALUES (?, ?, ?, TRUE, ?, ?)
    `;
    const values = [name, email, role, googleId || null, appleId || null];
    const [result] = await db.execute(query, values);
    return result.insertId;
  }

  /** Link an existing user account to a Google ID */
  static async linkGoogleId(userId, googleId) {
    const query = 'UPDATE users SET google_id = ?, email_verified = TRUE WHERE id = ?';
    const [result] = await db.execute(query, [googleId, userId]);
    return result.affectedRows > 0;
  }

  /** Link an existing user account to an Apple ID */
  static async linkAppleId(userId, appleId) {
    const query = 'UPDATE users SET apple_id = ?, email_verified = TRUE WHERE id = ?';
    const [result] = await db.execute(query, [appleId, userId]);
    return result.affectedRows > 0;
  }
}

module.exports = User;