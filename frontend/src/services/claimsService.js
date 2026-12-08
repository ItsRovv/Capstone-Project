import api, { apiError } from './api';

const data = (res) => res?.data ?? res;

export const claimsService = {
  list: ({ status, q } = {}) =>
    api.get('/claims', { params: { ...(status ? { status } : {}), ...(q ? { q } : {}) } }).then(data),
  consultPackages: () => api.get('/claims/consult-packages').then(data),
  events: () => api.get('/claims/events').then(data),
  get: (id) => api.get(`/claims/${id}`).then(data),
  update: (id, payload) => api.patch(`/claims/${id}`, payload).then(data),
  updatePackage: (consultationId, payload) => api.patch(`/claims/consult-packages/${consultationId}`, payload).then(data)
};

export { apiError };
