import api from './api';

export const queueService = {
  listToday: () => api.get('/queue/today').then((r) => r.data),
  countWaiting: () => api.get('/queue/today/count').then((r) => r.data),
  add: (patientId, consultationType = 'normal', trimester = null, extras = {}) =>
    api.post('/queue', {
      patient_id: patientId,
      consultation_type: consultationType,
      trimester,
      intake_vitals: extras.intakeVitals || null,
      vitals_flagged: Boolean(extras.vitalsFlagged)
    }).then((r) => r.data),
  updateStatus: (id, status) => api.patch(`/queue/${id}/status`, { status }).then((r) => r.data),
  setPriority: (id, priority) => api.patch(`/queue/${id}/priority`, { priority }).then((r) => r.data),
  callAgain: (id) => api.post(`/queue/${id}/call`).then((r) => r.data),
  remove: (id) => api.delete(`/queue/${id}`).then((r) => r.data),
};
