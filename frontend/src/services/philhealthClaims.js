import api from './api';

const data = (r) => r.data;

export const philhealthService = {
  list: ({ status, q } = {}) => {
    const params = {};
    if (status) params.status = status;
    if (q) params.q = q;
    return api.get('/philhealth-claims', { params }).then(data);
  },
  get: (id) => api.get(`/philhealth-claims/${id}`).then(data),
  update: (id, payload) => api.patch(`/philhealth-claims/${id}`, payload).then(data),
  setStatus: (id, payload) => api.post(`/philhealth-claims/${id}/status`, payload).then(data)
};
