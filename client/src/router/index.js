import { createRouter, createWebHistory } from "vue-router";
import { useAuthStore } from "../stores/authStore";
import { hasPermission } from "../utils/permissions";
import {
  loadDashboardHomeData,
  loadUsersData,
  loadUserEditData,
  loadUserConfigData,
  loadSpacesData,
  loadSpaceEditData,
  loadCategoriesData,
  loadCategoryEditData,
  loadEventsData,
  loadEventCreateData,
  loadEventEditData,
  loadBookingsData,
  loadBookingCreateData,
  loadBookingEditData,
  loadScreenData,
  loadCategoryCreateData,
} from "./fetchers";

const routes = [
  {
    path: "/",
    name: "index",
    component: () => import("../views/IndexView.vue"),
    meta: { allow: "any", layout: "default" },
  },

  {
    path: "/auth",
    meta: { allow: "any", layout: "auth" },
    children: [
      {
        path: "login",
        name: "authLogin",
        component: () => import("../views/Auth/LoginView.vue"),
        meta: { allow: "any", layout: "auth" },
      },
      {
        path: "forgotPassword",
        name: "authForgotPassword",
        component: () => import("../views/Auth/ForgotPasswordView.vue"),
        meta: { allow: "any", layout: "auth" },
      },
      {
        path: "magicLogin/:token",
        name: "authMagicLogin",
        component: () => import("../views/Auth/MagicLoginView.vue"),
        meta: { allow: "any", layout: "auth" },
        props: true,
      },
      {
        path: "resetPassword/:token",
        name: "authResetPassword",
        component: () => import("../views/Auth/ResetPasswordView.vue"),
        meta: { allow: "any", layout: "auth" },
        props: true,
      },
    ],
  },

  {
    path: "/dash",
    meta: { allow: "normalUser", layout: "dashboard" },
    children: [
      {
        path: "",
        name: "dashboard",
        redirect: "/dash/home",
      },
      {
        path: "home",
        name: "dashHome",
        component: () => import("../views/Dash/HomeView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        beforeEnter: loadDashboardHomeData,
      },

      {
        path: "users",
        name: "dashUsers",
        component: () => import("../views/Dash/UserTableView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        beforeEnter: loadUsersData,
      },
      {
        path: "users/new",
        name: "dashUsersNew",
        component: () => import("../views/Dash/UserFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
      },
      {
        path: "users/edit/:id",
        name: "dashUsersEdit",
        component: () => import("../views/Dash/UserFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        props: true,
        beforeEnter: loadUserEditData,
      },
      {
        path: "config",
        name: "dashUserConfig",
        component: () => import("../views/Dash/UserConfigView.vue"),
        meta: {
          allow: "normalUser",
          layout: "dashboard",
        },
        beforeEnter: loadUserConfigData,
      },
      {
        path: "settings",
        name: "dashSettings",
        component: () => import("../views/Dash/SettingsView.vue"),
        meta: { allow: "adminUser", layout: "dashboard" },
      },

      {
        path: "spaces",
        name: "dashSpaces",
        component: () => import("../views/Dash/SpacesTableView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        beforeEnter: loadSpacesData,
      },
      {
        path: "spaces/new",
        name: "dashSpacesNew",
        component: () => import("../views/Dash/SpacesFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
      },
      {
        path: "spaces/edit/:id",
        name: "dashSpacesEdit",
        component: () => import("../views/Dash/SpacesFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        props: true,
        beforeEnter: loadSpaceEditData,
      },

      {
        path: "categories",
        name: "dashCategories",
        component: () => import("../views/Dash/CategoriesTableView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        beforeEnter: loadCategoriesData,
      },
      {
        path: "categories/new",
        name: "dashCategoriesNew",
        component: () => import("../views/Dash/CategoriesFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        beforeEnter: loadCategoryCreateData,
      },
      {
        path: "categories/edit/:id",
        name: "dashCategoriesEdit",
        component: () => import("../views/Dash/CategoriesFormView.vue"),
        meta: { allow: "managerUser", layout: "dashboard" },
        props: true,
        beforeEnter: loadCategoryEditData,
      },

      {
        path: "events",
        name: "dashEvents",
        component: () => import("../views/Dash/EventsTableView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        beforeEnter: loadEventsData,
      },
      {
        path: "events/new",
        name: "dashEventsNew",
        component: () => import("../views/Dash/EventsFormView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        beforeEnter: loadEventCreateData,
      },
      {
        path: "events/edit/:id",
        name: "dashEventsEdit",
        component: () => import("../views/Dash/EventsFormView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        props: true,
        beforeEnter: loadEventEditData,
      },
      {
        path: "bookings",
        name: "dashBookings",
        component: () => import("../views/Dash/BookingsTableView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        beforeEnter: loadBookingsData,
      },
      {
        path: "bookings/new",
        name: "dashBookingsNew",
        component: () => import("../views/Dash/BookingFormView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        beforeEnter: loadBookingCreateData,
      },
      {
        path: "bookings/edit/:id",
        name: "dashBookingsEdit",
        component: () => import("../views/Dash/BookingFormView.vue"),
        meta: { allow: "normalUser", layout: "dashboard" },
        props: true,
        beforeEnter: loadBookingEditData,
      },
    ],
  },

  {
    path: "/info",
    meta: { allow: "any", layout: "info" },
    children: [
      {
        path: "screen",
        name: "infoScreen",
        component: () => import("../views/Info/ScreenView.vue"),
        meta: { allow: "any", layout: "info" },
        beforeEnter: loadScreenData,
      },
    ],
  },

  {
    path: "/error/:code(\\d{3})",
    name: "error",
    component: () => import("../views/Others/ErrorView.vue"),
    props: true,
    meta: { allow: "any", layout: "default" },
  },
  {
    path: "/:pathMatch(.*)*",
    name: "notFound",
    component: () => import("../views/Others/ErrorView.vue"),
    props: { code: "404" },
    meta: { allow: "any", layout: "default" },
  },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

// vue-router only fetches a view's code after its beforeEnter loader finishes. Starting it earlier lets both download
// at once; errors are left for the router, which imports the view again.
const preloadView = (to) => {
  const loadView = to.matched.at(-1)?.components?.default;
  if (typeof loadView === "function") loadView().catch(() => {});
};

/**
 * Starts downloading the view of the current URL while the session is still being checked. It relies on the user
 * remembered from the last visit, so it is only a guess: the guard below decides what is actually shown.
 */
export const preloadStartView = () => {
  const { isAuthenticated } = useAuthStore();
  const to = router.resolve(window.location.pathname);
  const isPublic = !to.meta.allow || to.meta.allow === "any";

  if (isAuthenticated && (to.path === "/" || to.path.startsWith("/auth"))) {
    preloadView(router.resolve({ name: "dashHome" }));
  } else if (!isAuthenticated && !isPublic) {
    preloadView(router.resolve({ name: "authLogin" }));
  } else {
    preloadView(to);
  }
};

router.beforeEach(async (to) => {
  const authStore = useAuthStore();
  const requiredPermission = to.meta.allow;

  if (authStore.isAuthenticated) {
    const userExists = await authStore.verifyUserExists();
    if (!userExists) {
      return {
        name: "authLogin",
        query: { message: "Tu sesión ha expirado porque el usuario ya no existe" },
      };
    }
  }

  if (authStore.isAuthenticated && (to.path === "/" || to.path.startsWith("/auth"))) {
    return { name: "dashHome" };
  }

  if (!requiredPermission || requiredPermission === "any") {
    preloadView(to);
    return true;
  }

  if (!authStore.isAuthenticated) {
    return {
      name: "authLogin",
      query: { redirect: to.fullPath },
    };
  }

  if (!hasPermission(authStore.userType, requiredPermission)) {
    return { name: "error", params: { code: "403" } };
  }

  preloadView(to);
  return true;
});

// Unexpected navigation failures (lazy chunk fails to load, a guard or beforeEnter throws) land on the 500 screen.
// Expected loader failures are handled inline by each view through `initialData.error`.
router.onError((error) => {
  console.error("Navigation error:", error);
  if (router.currentRoute.value.name !== "error") {
    router.replace({ name: "error", params: { code: "500" } });
  }
});

export default router;
