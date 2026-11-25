/**
 * API Service Client (public/js/api.js)
 * --------------------------------------
 * Handles HTTP requests, JWT token attachment, 401 redirection,
 * and user toast notifications.
 */

const API = {
  getToken() {
    return localStorage.getItem('factoryflow_token');
  },

  getUser() {
    try {
      return JSON.parse(localStorage.getItem('factoryflow_user') || 'null');
    } catch {
      return null;
    }
  },

  setSession(token, user) {
    localStorage.setItem('factoryflow_token', token);
    localStorage.setItem('factoryflow_user', JSON.stringify(user));
  },

  clearSession() {
    localStorage.removeItem('factoryflow_token');
    localStorage.removeItem('factoryflow_user');
  },

  async request(method, endpoint, data = null) {
    const headers = {
      'Content-Type': 'application/json'
    };

    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const options = {
      method,
      headers
    };

    if (data && (method === 'POST' || method === 'PUT')) {
      options.body = JSON.stringify(data);
    }

    try {
      const response = await fetch(endpoint, options);
      const resData = await response.json().catch(() => ({}));

      if (response.status === 401) {
        // Token expired or invalid
        this.clearSession();
        window.location.reload();
        throw new Error(resData.error || 'Session expired. Please log in again.');
      }

      if (!response.ok) {
        throw new Error(resData.error || `Request failed with status ${response.status}`);
      }

      return resData;
    } catch (err) {
      this.showToast(err.message, 'error');
      throw err;
    }
  },

  get(endpoint) {
    return this.request('GET', endpoint);
  },

  post(endpoint, data) {
    return this.request('POST', endpoint, data);
  },

  put(endpoint, data) {
    return this.request('PUT', endpoint, data);
  },

  showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let icon = 'ℹ️';
    if (type === 'success') icon = '✓';
    if (type === 'error') icon = '⚠️';

    toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(100%)';
      toast.style.transition = 'all 0.3s ease-out';
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }
};
