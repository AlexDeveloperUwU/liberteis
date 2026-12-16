import { defineStore } from "pinia";
import http from "@/utils/http";

export const useAuthStore = defineStore("auth", {
  state: () => ({
    user: JSON.parse(localStorage.getItem("auth_user")) || null,
    userVerified: false,
    lastUpdateStatus: null,
    lastLoginError: null,
  }),
  getters: {
    userType: (state) => state.user?.type || null,
    isAuthenticated: (state) => !!state.user,
    userId: (state) => state.user?.id || null,
  },
  actions: {
    async login(email, password) {
      this.lastLoginError = null;
      try {
        const response = await http.post("/api/auth/login", { email, password });
        if (response.data.success) {
          this.user = response.data.data.user;
          this.userVerified = true;
          localStorage.setItem("auth_user", JSON.stringify(this.user));
          return true;
        }
        return false;
      } catch (error) {
        console.error("Login error:", error);
        if (error.response?.status !== 401) this.lastLoginError = error.response?.data?.message || null;
        return false;
      }
    },
    async requestMagicLink(email) {
      try {
        const response = await http.post("/api/auth/magicLink", { email });
        return response.data;
      } catch (error) {
        return error.response?.data || { success: false };
      }
    },
    async magicLogin(token) {
      try {
        const response = await http.post("/api/auth/magicLogin", { token });
        if (response.data.success) {
          this.user = response.data.data.user;
          this.userVerified = true;
          localStorage.setItem("auth_user", JSON.stringify(this.user));
        }
        return response.data;
      } catch (error) {
        return error.response?.data || { success: false };
      }
    },
    async initSession() {
      try {
        const response = await http.get("/api/auth/me");
        this.user = response.data.data.user;
        this.userVerified = true;
        localStorage.setItem("auth_user", JSON.stringify(this.user));
      } catch (error) {
        if (error.response?.status === 401) {
          this.user = null;
          this.userVerified = false;
          localStorage.removeItem("auth_user");
        }
        // Any other error (network down, server unreachable): fail open and keep whatever
        // was hydrated from localStorage, matching verifyUserExists's fail-open behavior.
      }
    },
    async logout() {
      await http.post("/api/auth/logout");
      this.user = null;
      this.userVerified = false;
      localStorage.removeItem("auth_user");
      window.location.href = "/";
    },
    async verifyUserExists() {
      if (!this.isAuthenticated || !this.userId) return true;
      if (this.userVerified) return true;

      try {
        const response = await http.get(`/api/users?id=${this.userId}`);
        if (!response.data.success || !response.data.data) {
          await this.logout();
          return false;
        }
        this.userVerified = true;
        return true;
      } catch (error) {
        if (error.response && error.response.status === 404) {
          await this.logout();
          return false;
        }
        console.error("Error verificando existencia del usuario:", error);
        return true;
      }
    },
    async requestPasswordReset(email) {
      try {
        const response = await http.post("/api/auth/forgotPassword", { email });
        return response.data;
      } catch (error) {
        return error.response?.data || { success: false };
      }
    },
    async validateResetToken(token) {
      try {
        const response = await http.get(`/api/auth/resetPassword/${token}`);
        return response.data;
      } catch (error) {
        return error.response?.data || { success: false };
      }
    },
    async resetPassword(token, newPassword) {
      try {
        const response = await http.post("/api/auth/resetPassword", { token, password: newPassword });
        return response.data;
      } catch (error) {
        return error.response?.data || { success: false };
      }
    },
    async updateUserProfile(userData) {
      if (!this.isAuthenticated || !this.userId) return false;
      this.lastUpdateStatus = null;

      try {
        const response = await http.put(`/api/users?id=${this.userId}`, userData);

        if (response.data.success) {
          const safeFields = { ...userData };
          delete safeFields.password;
          delete safeFields.invalidateOtherSessions;
          this.user = { ...this.user, ...safeFields };
          localStorage.setItem("auth_user", JSON.stringify(this.user));
          return true;
        }
        return false;
      } catch (error) {
        console.error("Error actualizando perfil de usuario:", error);
        this.lastUpdateStatus = error.response?.status;
        return false;
      }
    },
  },
});
