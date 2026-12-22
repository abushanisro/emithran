import { apiClient } from './client';
import { setupInterceptors } from './interceptors';

export function initializeApiClient() {
  setupInterceptors(apiClient);
}
