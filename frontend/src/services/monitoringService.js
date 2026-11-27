import api from './api';

const data = (r) => r.data;

export const monitoringService = {
  returnVisits: (params) => api.get('/monitoring/return-visits', { params }).then(data),
  followupsMonth: (params) => api.get('/monitoring/followups-month', { params }).then(data)
};
