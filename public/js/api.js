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
    
    let icon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--info)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';
    if (type === 'success') icon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--success)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    if (type === 'error') icon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--danger)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';

    toast.innerHTML = `<span style="display:inline-flex;flex-shrink:0;">${icon}</span> <span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(100%)';
      toast.style.transition = 'all 0.3s ease-out';
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }
};
