import http from "@/utils/http";

const NOT_FOUND = { name: "error", params: { code: "404" } };
const isNotFound = (result) => (result.reason ?? result)?.response?.status === 404;

/**
 * Maps a booking row enriched by GET /api/bookings/dashboard (eventTitle, spaceName,
 * bookedByName, ...) to the calendar-event shape used by the dashboard and the info screen.
 * @param {object} booking - Enriched booking object.
 * @returns {object} Calendar event object.
 */
export const mapBookingToEvent = (booking) => {
  const bookingDate = new Date(booking.bookingDate);
  const duration = booking.eventDuration ?? 60;
  const endDate = new Date(bookingDate);
  endDate.setMinutes(endDate.getMinutes() + duration);

  const hours = Math.floor(duration / 60);
  const mins = duration % 60;
  const durationStr = hours > 0 && mins > 0 ? `${hours}h ${mins}min` : hours > 0 ? `${hours}h` : `${mins}min`;

  return {
    id: booking.id || booking._id,
    title: booking.eventTitle,
    start: bookingDate,
    end: endDate,
    description: booking.eventInfo,
    info: booking.eventInfo,
    bookingInfo: booking.info,
    coverUrl: booking.eventCoverUrl,
    bookingData: booking,
    spaceName: booking.spaceName,
    categoryName: booking.categoryName,
    bookedByName: booking.bookedByName,
    addedBy: booking.bookedByName,
    duration: durationStr,
  };
};

/**
 * Computes the MM/YY month-window (previous .. next month) around the current month.
 * @returns {{startMonth: string, endMonth: string}}
 */
export const getDashboardMonthWindow = () => {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth() + 1;

  const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;

  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
  const nextYear = currentMonth === 12 ? currentYear + 1 : currentYear;

  return {
    startMonth: `${prevMonth.toString().padStart(2, "0")}/${(prevYear % 100).toString().padStart(2, "0")}`,
    endMonth: `${nextMonth.toString().padStart(2, "0")}/${(nextYear % 100).toString().padStart(2, "0")}`,
  };
};

export const loadDashboardHomeData = async (to) => {
  try {
    const { startMonth, endMonth } = getDashboardMonthWindow();

    const response = await http.get(
      `/api/bookings/dashboard?startMonth=${startMonth}&endMonth=${endMonth}&timeZone=${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    );

    const data = response.data.success ? response.data.data || {} : null;
    const metricsRaw = data?.metrics || {};
    const metrics = {
      total: typeof metricsRaw.total === "number" ? metricsRaw.total : 0,
      done: typeof metricsRaw.done === "number" ? metricsRaw.done : 0,
      todo: typeof metricsRaw.todo === "number" ? metricsRaw.todo : 0,
    };
    const bookings = data?.bookings || [];

    to.meta.initialData = {
      metrics,
      bookings,
      startMonth,
      endMonth,
      error: !response.data.success,
      errorMessage: response.data.success ? "" : response.data.message,
    };
  } catch (error) {
    console.error("❌ Error fetching dashboard data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      bookings: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos del dashboard",
    };
  }
};

export const loadUsersData = async (to) => {
  try {
    const [metricsResult, usersResult] = await Promise.allSettled([
      http.get("/api/users/count"),
      http.get("/api/users"),
    ]);

    const metrics =
      metricsResult.status === "fulfilled" && metricsResult.value.data.success ? metricsResult.value.data.data : {};

    const users =
      usersResult.status === "fulfilled" && usersResult.value.data.success ? usersResult.value.data.data : [];

    const hasError =
      metricsResult.status === "rejected" ||
      usersResult.status === "rejected" ||
      (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) ||
      (usersResult.status === "fulfilled" && !usersResult.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (metricsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar métricas de usuarios";
      } else if (usersResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de usuarios";
      } else if (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) {
        errorMessage = metricsResult.value.data.message;
      } else if (usersResult.status === "fulfilled" && !usersResult.value.data.success) {
        errorMessage = usersResult.value.data.message;
      }
    }

    to.meta.initialData = {
      metrics,
      users,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching users data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      users: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de usuarios",
    };
  }
};

export const loadUserEditData = async (to) => {
  try {
    const userId = to.params.id;
    const userResponse = await http.get(`/api/users?id=${userId}&includeInactive=true`);

    to.meta.initialData = {
      user: userResponse.data.success ? userResponse.data.data : null,
      error: !userResponse.data.success,
      errorMessage: !userResponse.data.success ? userResponse.data.message : null,
    };
  } catch (error) {
    if (isNotFound(error)) return NOT_FOUND;
    console.error("Error fetching user data:", error.message || error);
    to.meta.initialData = {
      user: null,
      error: true,
      errorMessage: "Error de conexión al cargar datos del usuario",
    };
  }
};

export const loadUserConfigData = async (to) => {
  try {
    const { useAuthStore } = await import("@/stores/authStore");
    const authStore = useAuthStore();
    const userId = authStore.userId;

    if (!userId) {
      to.meta.initialData = {
        user: null,
        error: true,
        errorMessage: "Usuario no autenticado o ID no disponible",
      };
      return;
    }

    const userResponse = await http.get(`/api/users?id=${userId}`);

    to.meta.initialData = {
      user: userResponse.data.success ? userResponse.data.data : null,
      error: !userResponse.data.success,
      errorMessage: !userResponse.data.success ? userResponse.data.message : null,
    };
  } catch (error) {
    console.error("Error fetching user config data:", error.message || error);
    to.meta.initialData = {
      user: null,
      error: true,
      errorMessage: "Error de conexión al cargar datos del usuario",
    };
  }
};

export const loadSpacesData = async (to) => {
  try {
    const [metricsResult, spacesResult] = await Promise.allSettled([
      http.get("/api/spaces/count"),
      http.get("/api/spaces"),
    ]);

    const metrics =
      metricsResult.status === "fulfilled" && metricsResult.value.data.success ? metricsResult.value.data.data : {};

    const spaces =
      spacesResult.status === "fulfilled" && spacesResult.value.data.success ? spacesResult.value.data.data : [];

    const hasError =
      metricsResult.status === "rejected" ||
      spacesResult.status === "rejected" ||
      (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) ||
      (spacesResult.status === "fulfilled" && !spacesResult.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (metricsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar métricas de espacios";
      } else if (spacesResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de espacios";
      } else if (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) {
        errorMessage = metricsResult.value.data.message;
      } else if (spacesResult.status === "fulfilled" && !spacesResult.value.data.success) {
        errorMessage = spacesResult.value.data.message;
      }
    }

    to.meta.initialData = {
      metrics,
      spaces,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching spaces data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      spaces: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de espacios",
    };
  }
};

export const loadSpaceEditData = async (to) => {
  try {
    const spaceId = to.params.id;
    const spaceResponse = await http.get(`/api/spaces?id=${spaceId}&includeInactive=true`);

    to.meta.initialData = {
      space: spaceResponse.data.success ? spaceResponse.data.data : null,
      error: !spaceResponse.data.success,
      errorMessage: !spaceResponse.data.success ? spaceResponse.data.message : null,
    };
  } catch (error) {
    if (isNotFound(error)) return NOT_FOUND;
    console.error("Error fetching space data:", error.message || error);
    to.meta.initialData = {
      space: null,
      error: true,
      errorMessage: "Error de conexión al cargar datos del espacio",
    };
  }
};

export const loadCategoriesData = async (to) => {
  try {
    const [metricsResult, categoriesResult, spacesResult] = await Promise.allSettled([
      http.get("/api/categories/count"),
      http.get("/api/categories"),
      http.get("/api/spaces"),
    ]);

    const metrics =
      metricsResult.status === "fulfilled" && metricsResult.value.data.success ? metricsResult.value.data.data : {};

    const categories =
      categoriesResult.status === "fulfilled" && categoriesResult.value.data.success
        ? categoriesResult.value.data.data
        : [];

    const spaces =
      spacesResult.status === "fulfilled" && spacesResult.value.data.success ? spacesResult.value.data.data : [];

    const hasError =
      metricsResult.status === "rejected" ||
      categoriesResult.status === "rejected" ||
      spacesResult.status === "rejected" ||
      (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) ||
      (categoriesResult.status === "fulfilled" && !categoriesResult.value.data.success) ||
      (spacesResult.status === "fulfilled" && !spacesResult.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (metricsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar métricas de categorías";
      } else if (categoriesResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de categorías";
      } else if (spacesResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de espacios";
      } else if (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) {
        errorMessage = metricsResult.value.data.message;
      } else if (categoriesResult.status === "fulfilled" && !categoriesResult.value.data.success) {
        errorMessage = categoriesResult.value.data.message;
      } else if (spacesResult.status === "fulfilled" && !spacesResult.value.data.success) {
        errorMessage = spacesResult.value.data.message;
      }
    }

    to.meta.initialData = {
      metrics,
      categories,
      spaces,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching categories data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      categories: [],
      spaces: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de categorías",
    };
  }
};

export const loadCategoryEditData = async (to) => {
  try {
    const categoryId = to.params.id;
    const [categoryResponse, spacesResponse] = await Promise.allSettled([
      http.get(`/api/categories?id=${categoryId}&includeInactive=true`),
      http.get("/api/spaces"),
    ]);

    if (isNotFound(categoryResponse)) return NOT_FOUND;

    const category =
      categoryResponse.status === "fulfilled" && categoryResponse.value.data.success
        ? categoryResponse.value.data.data
        : null;

    const spaces =
      spacesResponse.status === "fulfilled" && spacesResponse.value.data.success ? spacesResponse.value.data.data : [];

    const hasError =
      categoryResponse.status === "rejected" ||
      spacesResponse.status === "rejected" ||
      (categoryResponse.status === "fulfilled" && !categoryResponse.value.data.success) ||
      (spacesResponse.status === "fulfilled" && !spacesResponse.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (categoryResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar datos de la categoría";
      } else if (spacesResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar espacios disponibles";
      } else {
        errorMessage = categoryResponse.value.data.message || spacesResponse.value.data.message;
      }
    }

    to.meta.initialData = {
      category,
      spaces,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching category data:", error.message || error);
    to.meta.initialData = {
      category: null,
      spaces: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de la categoría",
    };
  }
};

export const loadEventsData = async (to) => {
  try {
    const [metricsResult, eventsResult, categoriesResult] = await Promise.allSettled([
      http.get("/api/events/count"),
      http.get("/api/events"),
      http.get("/api/categories"),
    ]);

    const metrics =
      metricsResult.status === "fulfilled" && metricsResult.value.data.success ? metricsResult.value.data.data : {};

    const events =
      eventsResult.status === "fulfilled" && eventsResult.value.data.success ? eventsResult.value.data.data : [];

    let categories =
      categoriesResult.status === "fulfilled" && categoriesResult.value.data.success
        ? categoriesResult.value.data.data
        : [];

    categories = categories.map((category) => ({
      ...category,
      _id: category._id || category.id,
    }));

    const hasError =
      metricsResult.status === "rejected" ||
      eventsResult.status === "rejected" ||
      categoriesResult.status === "rejected" ||
      (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) ||
      (eventsResult.status === "fulfilled" && !eventsResult.value.data.success) ||
      (categoriesResult.status === "fulfilled" && !categoriesResult.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (metricsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar métricas de eventos";
      } else if (eventsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de eventos";
      } else if (categoriesResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar categorías";
      } else if (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) {
        errorMessage = metricsResult.value.data.message;
      } else if (eventsResult.status === "fulfilled" && !eventsResult.value.data.success) {
        errorMessage = eventsResult.value.data.message;
      } else if (categoriesResult.status === "fulfilled" && !categoriesResult.value.data.success) {
        errorMessage = categoriesResult.value.data.message;
      }
    }

    to.meta.initialData = {
      metrics,
      events,
      categories,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching events data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      events: [],
      categories: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de eventos",
    };
  }
};

export const loadEventCreateData = async (to) => {
  try {
    const categoriesResponse = await http.get("/api/categories");

    let categories = categoriesResponse.data.success ? categoriesResponse.data.data : [];

    categories = categories.map((category) => ({
      ...category,
      _id: category._id || category.id,
    }));

    to.meta.initialData = {
      categories,
      error: !categoriesResponse.data.success,
      errorMessage: !categoriesResponse.data.success ? categoriesResponse.data.message : null,
    };
  } catch (error) {
    console.error("Error loading categories:", error.message || error);
    to.meta.initialData = {
      categories: [],
      error: true,
      errorMessage: "Error de conexión al cargar categorías disponibles",
    };
  }
};

export const loadEventEditData = async (to) => {
  try {
    const eventId = to.params.id;
    const [eventResponse, categoriesResponse] = await Promise.allSettled([
      http.get(`/api/events?id=${eventId}&includeInactive=true`),
      http.get("/api/categories"),
    ]);

    if (isNotFound(eventResponse)) return NOT_FOUND;

    const event =
      eventResponse.status === "fulfilled" && eventResponse.value.data.success ? eventResponse.value.data.data : null;

    let categories =
      categoriesResponse.status === "fulfilled" && categoriesResponse.value.data.success
        ? categoriesResponse.value.data.data
        : [];

    categories = categories.map((category) => ({
      ...category,
      _id: category._id || category.id,
    }));

    const hasError =
      eventResponse.status === "rejected" ||
      categoriesResponse.status === "rejected" ||
      (eventResponse.status === "fulfilled" && !eventResponse.value.data.success) ||
      (categoriesResponse.status === "fulfilled" && !categoriesResponse.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (eventResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar datos del evento";
      } else if (categoriesResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar categorías disponibles";
      } else {
        errorMessage = eventResponse.value.data.message || categoriesResponse.value.data.message;
      }
    }

    to.meta.initialData = {
      event,
      categories,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching event data:", error.message || error);
    to.meta.initialData = {
      event: null,
      categories: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos del evento",
    };
  }
};

export const loadBookingsData = async (to) => {
  try {
    const [metricsResult, bookingsResult, eventsResult, spacesResult] = await Promise.allSettled([
      http.get("/api/bookings/count"),
      http.get("/api/bookings"),
      http.get("/api/events"),
      http.get("/api/spaces"),
    ]);

    const metrics =
      metricsResult.status === "fulfilled" && metricsResult.value.data.success ? metricsResult.value.data.data : {};

    const bookings =
      bookingsResult.status === "fulfilled" && bookingsResult.value.data.success ? bookingsResult.value.data.data : [];

    const events =
      eventsResult.status === "fulfilled" && eventsResult.value.data.success ? eventsResult.value.data.data : [];

    const spaces =
      spacesResult.status === "fulfilled" && spacesResult.value.data.success ? spacesResult.value.data.data : [];

    const hasError =
      metricsResult.status === "rejected" ||
      bookingsResult.status === "rejected" ||
      eventsResult.status === "rejected" ||
      (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) ||
      (bookingsResult.status === "fulfilled" && !bookingsResult.value.data.success) ||
      (eventsResult.status === "fulfilled" && !eventsResult.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (metricsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar métricas de reservas";
      } else if (bookingsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar lista de reservas";
      } else if (eventsResult.status === "rejected") {
        errorMessage = "Error de conexión al cargar eventos";
      } else if (metricsResult.status === "fulfilled" && !metricsResult.value.data.success) {
        errorMessage = metricsResult.value.data.message;
      } else if (bookingsResult.status === "fulfilled" && !bookingsResult.value.data.success) {
        errorMessage = bookingsResult.value.data.message;
      } else if (eventsResult.status === "fulfilled" && !eventsResult.value.data.success) {
        errorMessage = eventsResult.value.data.message;
      }
    }

    to.meta.initialData = {
      metrics,
      bookings,
      events,
      spaces,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching bookings data:", error.message || error);
    to.meta.initialData = {
      metrics: {},
      bookings: [],
      events: [],
      spaces: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de reservas",
    };
  }
};

export const loadBookingCreateData = async (to) => {
  try {
    const eventsResponse = await http.get("/api/events");

    const events = eventsResponse.data.success ? eventsResponse.data.data : [];

    to.meta.initialData = {
      events,
      error: !eventsResponse.data.success,
      errorMessage: !eventsResponse.data.success ? eventsResponse.data.message : null,
    };
  } catch (error) {
    console.error("Error loading events for booking creation:", error.message || error);
    to.meta.initialData = {
      events: [],
      error: true,
      errorMessage: "Error de conexión al cargar eventos disponibles",
    };
  }
};

export const loadBookingEditData = async (to) => {
  // The form shows itself once it has the spaces. Asking for them now saves it a round trip; it handles their errors.
  const spacesRequest = http.get("/api/spaces");
  spacesRequest.catch(() => {});

  try {
    const bookingId = to.params.id;
    const [bookingResponse, eventsResponse] = await Promise.allSettled([
      http.get(`/api/bookings?id=${bookingId}&includeInactive=true`),
      http.get("/api/events"),
    ]);

    if (isNotFound(bookingResponse)) return NOT_FOUND;

    const booking =
      bookingResponse.status === "fulfilled" && bookingResponse.value.data.success
        ? bookingResponse.value.data.data
        : null;

    const events =
      eventsResponse.status === "fulfilled" && eventsResponse.value.data.success ? eventsResponse.value.data.data : [];

    const hasError =
      bookingResponse.status === "rejected" ||
      eventsResponse.status === "rejected" ||
      (bookingResponse.status === "fulfilled" && !bookingResponse.value.data.success) ||
      (eventsResponse.status === "fulfilled" && !eventsResponse.value.data.success);

    let errorMessage = null;
    if (hasError) {
      if (bookingResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar datos de la reserva";
      } else if (eventsResponse.status === "rejected") {
        errorMessage = "Error de conexión al cargar eventos disponibles";
      } else {
        errorMessage = bookingResponse.value.data.message || eventsResponse.value.data.message;
      }
    }

    to.meta.initialData = {
      spacesRequest,
      booking,
      events,
      error: hasError,
      errorMessage,
    };
  } catch (error) {
    console.error("Error fetching booking data:", error.message || error);
    to.meta.initialData = {
      spacesRequest,
      booking: null,
      events: [],
      error: true,
      errorMessage: "Error de conexión al cargar datos de la reserva",
    };
  }
};

const cacheSystem = {
  data: {},
  timestamps: {},
  maxAge: {
    default: 5 * 60 * 1000,
    screenEvents: 3 * 60 * 1000,
  },

  save(key, data) {
    this.data[key] = JSON.parse(JSON.stringify(data));
    this.timestamps[key] = Date.now();
    return data;
  },

  get(key, maxAgeOverride) {
    const cachedData = this.data[key];
    const timestamp = this.timestamps[key];

    if (!cachedData || !timestamp) return null;

    const maxAge = maxAgeOverride || this.maxAge[key] || this.maxAge.default;
    const now = Date.now();

    if (now - timestamp > maxAge) return null;

    return JSON.parse(JSON.stringify(cachedData));
  },

  isValid(key, maxAgeOverride) {
    const timestamp = this.timestamps[key];
    if (!timestamp) return false;

    const maxAge = maxAgeOverride || this.maxAge[key] || this.maxAge.default;
    return Date.now() - timestamp < maxAge;
  },

  clear(key = null) {
    if (key) {
      delete this.data[key];
      delete this.timestamps[key];
    } else {
      this.data = {};
      this.timestamps = {};
    }
  },
};

export const loadScreenData = async (to) => {
  try {
    const cacheKey = "screenEvents";
    let events = cacheSystem.get(cacheKey);

    if (events) {
      to.meta.initialData = {
        events,
        cachedAt: cacheSystem.timestamps[cacheKey],
        error: false,
      };
      return;
    }

    const now = new Date();
    const nextWeek = new Date(now);
    nextWeek.setDate(now.getDate() + 7);

    const startDate = now.toISOString();
    const endDate = nextWeek.toISOString();

    const response = await http.get(`/api/bookings/dashboard?startDate=${startDate}&endDate=${endDate}`);

    if (!response.data.success) {
      throw new Error(response.data.message || "Error al obtener reservas");
    }

    events = (response.data.data.bookings || []).map(mapBookingToEvent);

    events.sort((a, b) => a.start - b.start);

    cacheSystem.save(cacheKey, events);

    to.meta.initialData = {
      events,
      cachedAt: null,
      error: false,
    };
  } catch (error) {
    console.error("❌ Error al cargar datos para pantalla:", error.message || error);
    to.meta.initialData = {
      events: [],
      error: true,
      errorMessage: "Error de conexión al cargar eventos",
    };
  }
};

export const loadCategoryCreateData = async (to) => {
  try {
    const spacesResponse = await http.get("/api/spaces");
    to.meta.initialData = {
      spaces: spacesResponse.data.success ? spacesResponse.data.data : [],
      error: !spacesResponse.data.success,
      errorMessage: !spacesResponse.data.success ? spacesResponse.data.message : null,
    };
  } catch (error) {
    console.error("Error loading spaces:", error.message || error);
    to.meta.initialData = {
      spaces: [],
      error: true,
      errorMessage: "Error de conexión al cargar espacios disponibles",
    };
  }
};
