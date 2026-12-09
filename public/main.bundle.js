(() => {
  // node_modules/@capacitor/core/dist/index.js
  var ExceptionCode;
  (function(ExceptionCode2) {
    ExceptionCode2["Unimplemented"] = "UNIMPLEMENTED";
    ExceptionCode2["Unavailable"] = "UNAVAILABLE";
  })(ExceptionCode || (ExceptionCode = {}));
  var CapacitorException = class extends Error {
    constructor(message, code, data) {
      super(message);
      this.message = message;
      this.code = code;
      this.data = data;
    }
  };
  var getPlatformId = (win) => {
    var _a, _b;
    if (win === null || win === void 0 ? void 0 : win.androidBridge) {
      return "android";
    } else if ((_b = (_a = win === null || win === void 0 ? void 0 : win.webkit) === null || _a === void 0 ? void 0 : _a.messageHandlers) === null || _b === void 0 ? void 0 : _b.bridge) {
      return "ios";
    } else {
      return "web";
    }
  };
  var createCapacitor = (win) => {
    const capCustomPlatform = win.CapacitorCustomPlatform || null;
    const cap = win.Capacitor || {};
    const Plugins = cap.Plugins = cap.Plugins || {};
    const getPlatform = () => {
      return capCustomPlatform !== null ? capCustomPlatform.name : getPlatformId(win);
    };
    const isNativePlatform = () => getPlatform() !== "web";
    const isPluginAvailable = (pluginName) => {
      const plugin = registeredPlugins.get(pluginName);
      if (plugin === null || plugin === void 0 ? void 0 : plugin.platforms.has(getPlatform())) {
        return true;
      }
      if (getPluginHeader(pluginName)) {
        return true;
      }
      return false;
    };
    const getPluginHeader = (pluginName) => {
      var _a;
      return (_a = cap.PluginHeaders) === null || _a === void 0 ? void 0 : _a.find((h) => h.name === pluginName);
    };
    const handleError = (err) => win.console.error(err);
    const registeredPlugins = /* @__PURE__ */ new Map();
    const registerPlugin2 = (pluginName, jsImplementations = {}) => {
      const registeredPlugin = registeredPlugins.get(pluginName);
      if (registeredPlugin) {
        console.warn(`Capacitor plugin "${pluginName}" already registered. Cannot register plugins twice.`);
        return registeredPlugin.proxy;
      }
      const platform = getPlatform();
      const pluginHeader = getPluginHeader(pluginName);
      let jsImplementation;
      const loadPluginImplementation = async () => {
        if (!jsImplementation && platform in jsImplementations) {
          jsImplementation = typeof jsImplementations[platform] === "function" ? jsImplementation = await jsImplementations[platform]() : jsImplementation = jsImplementations[platform];
        } else if (capCustomPlatform !== null && !jsImplementation && "web" in jsImplementations) {
          jsImplementation = typeof jsImplementations["web"] === "function" ? jsImplementation = await jsImplementations["web"]() : jsImplementation = jsImplementations["web"];
        }
        return jsImplementation;
      };
      const createPluginMethod = (impl, prop) => {
        var _a, _b;
        if (pluginHeader) {
          const methodHeader = pluginHeader === null || pluginHeader === void 0 ? void 0 : pluginHeader.methods.find((m) => prop === m.name);
          if (methodHeader) {
            if (methodHeader.rtype === "promise") {
              return (options) => cap.nativePromise(pluginName, prop.toString(), options);
            } else {
              return (options, callback) => cap.nativeCallback(pluginName, prop.toString(), options, callback);
            }
          } else if (impl) {
            return (_a = impl[prop]) === null || _a === void 0 ? void 0 : _a.bind(impl);
          }
        } else if (impl) {
          return (_b = impl[prop]) === null || _b === void 0 ? void 0 : _b.bind(impl);
        } else {
          throw new CapacitorException(`"${pluginName}" plugin is not implemented on ${platform}`, ExceptionCode.Unimplemented);
        }
      };
      const createPluginMethodWrapper = (prop) => {
        let remove;
        const wrapper = (...args) => {
          const p = loadPluginImplementation().then((impl) => {
            const fn = createPluginMethod(impl, prop);
            if (fn) {
              const p2 = fn(...args);
              remove = p2 === null || p2 === void 0 ? void 0 : p2.remove;
              return p2;
            } else {
              throw new CapacitorException(`"${pluginName}.${prop}()" is not implemented on ${platform}`, ExceptionCode.Unimplemented);
            }
          });
          if (prop === "addListener") {
            p.remove = async () => remove();
          }
          return p;
        };
        wrapper.toString = () => `${prop.toString()}() { [capacitor code] }`;
        Object.defineProperty(wrapper, "name", {
          value: prop,
          writable: false,
          configurable: false
        });
        return wrapper;
      };
      const addListener = createPluginMethodWrapper("addListener");
      const removeListener = createPluginMethodWrapper("removeListener");
      const addListenerNative = (eventName, callback) => {
        const call = addListener({ eventName }, callback).then((callbackId) => callbackId);
        const remove = async () => {
          const callbackId = await call;
          await removeListener({
            eventName,
            callbackId
          });
        };
        const p = new Promise((resolve) => call.then(() => resolve({ remove })));
        p.remove = async () => {
          console.warn(`Using addListener() without 'await' is deprecated.`);
          await remove();
        };
        return p;
      };
      const proxy = new Proxy({}, {
        get(_, prop) {
          switch (prop) {
            // https://github.com/facebook/react/issues/20030
            case "$$typeof":
              return void 0;
            case "toJSON":
              return () => ({});
            case "addListener":
              return pluginHeader ? addListenerNative : addListener;
            case "removeListener":
              return removeListener;
            default:
              return createPluginMethodWrapper(prop);
          }
        }
      });
      Plugins[pluginName] = proxy;
      registeredPlugins.set(pluginName, {
        name: pluginName,
        proxy,
        platforms: /* @__PURE__ */ new Set([...Object.keys(jsImplementations), ...pluginHeader ? [platform] : []])
      });
      return proxy;
    };
    if (!cap.convertFileSrc) {
      cap.convertFileSrc = (filePath) => filePath;
    }
    cap.getPlatform = getPlatform;
    cap.handleError = handleError;
    cap.isNativePlatform = isNativePlatform;
    cap.isPluginAvailable = isPluginAvailable;
    cap.registerPlugin = registerPlugin2;
    cap.Exception = CapacitorException;
    cap.DEBUG = !!cap.DEBUG;
    cap.isLoggingEnabled = !!cap.isLoggingEnabled;
    return cap;
  };
  var initCapacitorGlobal = (win) => win.Capacitor = createCapacitor(win);
  var Capacitor = /* @__PURE__ */ initCapacitorGlobal(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : {});
  var registerPlugin = Capacitor.registerPlugin;
  var WebPlugin = class {
    constructor() {
      this.listeners = {};
      this.retainedEventArguments = {};
      this.windowListeners = {};
    }
    addListener(eventName, listenerFunc) {
      let firstListener = false;
      const listeners = this.listeners[eventName];
      if (!listeners) {
        this.listeners[eventName] = [];
        firstListener = true;
      }
      this.listeners[eventName].push(listenerFunc);
      const windowListener = this.windowListeners[eventName];
      if (windowListener && !windowListener.registered) {
        this.addWindowListener(windowListener);
      }
      if (firstListener) {
        this.sendRetainedArgumentsForEvent(eventName);
      }
      const remove = async () => this.removeListener(eventName, listenerFunc);
      const p = Promise.resolve({ remove });
      return p;
    }
    async removeAllListeners() {
      this.listeners = {};
      for (const listener in this.windowListeners) {
        this.removeWindowListener(this.windowListeners[listener]);
      }
      this.windowListeners = {};
    }
    notifyListeners(eventName, data, retainUntilConsumed) {
      const listeners = this.listeners[eventName];
      if (!listeners) {
        if (retainUntilConsumed) {
          let args = this.retainedEventArguments[eventName];
          if (!args) {
            args = [];
          }
          args.push(data);
          this.retainedEventArguments[eventName] = args;
        }
        return;
      }
      listeners.forEach((listener) => listener(data));
    }
    hasListeners(eventName) {
      var _a;
      return !!((_a = this.listeners[eventName]) === null || _a === void 0 ? void 0 : _a.length);
    }
    registerWindowListener(windowEventName, pluginEventName) {
      this.windowListeners[pluginEventName] = {
        registered: false,
        windowEventName,
        pluginEventName,
        handler: (event) => {
          this.notifyListeners(pluginEventName, event);
        }
      };
    }
    unimplemented(msg = "not implemented") {
      return new Capacitor.Exception(msg, ExceptionCode.Unimplemented);
    }
    unavailable(msg = "not available") {
      return new Capacitor.Exception(msg, ExceptionCode.Unavailable);
    }
    async removeListener(eventName, listenerFunc) {
      const listeners = this.listeners[eventName];
      if (!listeners) {
        return;
      }
      const index = listeners.indexOf(listenerFunc);
      if (index !== -1) {
        this.listeners[eventName].splice(index, 1);
      }
      if (!this.listeners[eventName].length) {
        this.removeWindowListener(this.windowListeners[eventName]);
      }
    }
    addWindowListener(handle) {
      window.addEventListener(handle.windowEventName, handle.handler);
      handle.registered = true;
    }
    removeWindowListener(handle) {
      if (!handle) {
        return;
      }
      window.removeEventListener(handle.windowEventName, handle.handler);
      handle.registered = false;
    }
    sendRetainedArgumentsForEvent(eventName) {
      const args = this.retainedEventArguments[eventName];
      if (!args) {
        return;
      }
      delete this.retainedEventArguments[eventName];
      args.forEach((arg) => {
        this.notifyListeners(eventName, arg);
      });
    }
  };
  var encode = (str) => encodeURIComponent(str).replace(/%(2[346B]|5E|60|7C)/g, decodeURIComponent).replace(/[()]/g, escape);
  var decode = (str) => str.replace(/(%[\dA-F]{2})+/gi, decodeURIComponent);
  var CapacitorCookiesPluginWeb = class extends WebPlugin {
    async getCookies() {
      const cookies = document.cookie;
      const cookieMap = {};
      cookies.split(";").forEach((cookie) => {
        if (cookie.length <= 0)
          return;
        let [key, value] = cookie.replace(/=/, "CAP_COOKIE").split("CAP_COOKIE");
        key = decode(key).trim();
        value = decode(value).trim();
        cookieMap[key] = value;
      });
      return cookieMap;
    }
    async setCookie(options) {
      try {
        const encodedKey = encode(options.key);
        const encodedValue = encode(options.value);
        const expires = options.expires ? `; expires=${options.expires.replace("expires=", "")}` : "";
        const path = (options.path || "/").replace("path=", "");
        const domain = options.url != null && options.url.length > 0 ? `domain=${options.url}` : "";
        document.cookie = `${encodedKey}=${encodedValue || ""}${expires}; path=${path}; ${domain};`;
      } catch (error) {
        return Promise.reject(error);
      }
    }
    async deleteCookie(options) {
      try {
        document.cookie = `${options.key}=; Max-Age=0`;
      } catch (error) {
        return Promise.reject(error);
      }
    }
    async clearCookies() {
      try {
        const cookies = document.cookie.split(";") || [];
        for (const cookie of cookies) {
          document.cookie = cookie.replace(/^ +/, "").replace(/=.*/, `=;expires=${(/* @__PURE__ */ new Date()).toUTCString()};path=/`);
        }
      } catch (error) {
        return Promise.reject(error);
      }
    }
    async clearAllCookies() {
      try {
        await this.clearCookies();
      } catch (error) {
        return Promise.reject(error);
      }
    }
  };
  var CapacitorCookies = registerPlugin("CapacitorCookies", {
    web: () => new CapacitorCookiesPluginWeb()
  });
  var readBlobAsBase64 = async (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64String = reader.result;
      resolve(base64String.indexOf(",") >= 0 ? base64String.split(",")[1] : base64String);
    };
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(blob);
  });
  var normalizeHttpHeaders = (headers = {}) => {
    const originalKeys = Object.keys(headers);
    const loweredKeys = Object.keys(headers).map((k) => k.toLocaleLowerCase());
    const normalized = loweredKeys.reduce((acc, key, index) => {
      acc[key] = headers[originalKeys[index]];
      return acc;
    }, {});
    return normalized;
  };
  var buildUrlParams = (params, shouldEncode = true) => {
    if (!params)
      return null;
    const output = Object.entries(params).reduce((accumulator, entry) => {
      const [key, value] = entry;
      let encodedValue;
      let item;
      if (Array.isArray(value)) {
        item = "";
        value.forEach((str) => {
          encodedValue = shouldEncode ? encodeURIComponent(str) : str;
          item += `${key}=${encodedValue}&`;
        });
        item.slice(0, -1);
      } else {
        encodedValue = shouldEncode ? encodeURIComponent(value) : value;
        item = `${key}=${encodedValue}`;
      }
      return `${accumulator}&${item}`;
    }, "");
    return output.substr(1);
  };
  var buildRequestInit = (options, extra = {}) => {
    const output = Object.assign({ method: options.method || "GET", headers: options.headers }, extra);
    const headers = normalizeHttpHeaders(options.headers);
    const type = headers["content-type"] || "";
    if (typeof options.data === "string") {
      output.body = options.data;
    } else if (type.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(options.data || {})) {
        params.set(key, value);
      }
      output.body = params.toString();
    } else if (type.includes("multipart/form-data") || options.data instanceof FormData) {
      const form = new FormData();
      if (options.data instanceof FormData) {
        options.data.forEach((value, key) => {
          form.append(key, value);
        });
      } else {
        for (const key of Object.keys(options.data)) {
          form.append(key, options.data[key]);
        }
      }
      output.body = form;
      const headers2 = new Headers(output.headers);
      headers2.delete("content-type");
      output.headers = headers2;
    } else if (type.includes("application/json") || typeof options.data === "object") {
      output.body = JSON.stringify(options.data);
    }
    return output;
  };
  var CapacitorHttpPluginWeb = class extends WebPlugin {
    /**
     * Perform an Http request given a set of options
     * @param options Options to build the HTTP request
     */
    async request(options) {
      const requestInit = buildRequestInit(options, options.webFetchExtra);
      const urlParams = buildUrlParams(options.params, options.shouldEncodeUrlParams);
      const url = urlParams ? `${options.url}?${urlParams}` : options.url;
      const response = await fetch(url, requestInit);
      const contentType = response.headers.get("content-type") || "";
      let { responseType = "text" } = response.ok ? options : {};
      if (contentType.includes("application/json")) {
        responseType = "json";
      }
      let data;
      let blob;
      switch (responseType) {
        case "arraybuffer":
        case "blob":
          blob = await response.blob();
          data = await readBlobAsBase64(blob);
          break;
        case "json":
          data = await response.json();
          break;
        case "document":
        case "text":
        default:
          data = await response.text();
      }
      const headers = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      return {
        data,
        headers,
        status: response.status,
        url: response.url
      };
    }
    /**
     * Perform an Http GET request given a set of options
     * @param options Options to build the HTTP request
     */
    async get(options) {
      return this.request(Object.assign(Object.assign({}, options), { method: "GET" }));
    }
    /**
     * Perform an Http POST request given a set of options
     * @param options Options to build the HTTP request
     */
    async post(options) {
      return this.request(Object.assign(Object.assign({}, options), { method: "POST" }));
    }
    /**
     * Perform an Http PUT request given a set of options
     * @param options Options to build the HTTP request
     */
    async put(options) {
      return this.request(Object.assign(Object.assign({}, options), { method: "PUT" }));
    }
    /**
     * Perform an Http PATCH request given a set of options
     * @param options Options to build the HTTP request
     */
    async patch(options) {
      return this.request(Object.assign(Object.assign({}, options), { method: "PATCH" }));
    }
    /**
     * Perform an Http DELETE request given a set of options
     * @param options Options to build the HTTP request
     */
    async delete(options) {
      return this.request(Object.assign(Object.assign({}, options), { method: "DELETE" }));
    }
  };
  var CapacitorHttp = registerPlugin("CapacitorHttp", {
    web: () => new CapacitorHttpPluginWeb()
  });
  var SystemBarsStyle;
  (function(SystemBarsStyle2) {
    SystemBarsStyle2["Dark"] = "DARK";
    SystemBarsStyle2["Light"] = "LIGHT";
    SystemBarsStyle2["Default"] = "DEFAULT";
  })(SystemBarsStyle || (SystemBarsStyle = {}));
  var SystemBarType;
  (function(SystemBarType2) {
    SystemBarType2["StatusBar"] = "StatusBar";
    SystemBarType2["NavigationBar"] = "NavigationBar";
  })(SystemBarType || (SystemBarType = {}));
  var SystemBarsPluginWeb = class extends WebPlugin {
    async setStyle() {
      this.unavailable("not available for web");
    }
    async setAnimation() {
      this.unavailable("not available for web");
    }
    async show() {
      this.unavailable("not available for web");
    }
    async hide() {
      this.unavailable("not available for web");
    }
  };
  var SystemBars = registerPlugin("SystemBars", {
    web: () => new SystemBarsPluginWeb()
  });

  // node_modules/@capacitor/push-notifications/dist/esm/index.js
  var PushNotifications = registerPlugin("PushNotifications", {});

  // public/main.js
  var muloqSocket = null;
  var videoCallPeerConnection = null;
  var videoCallLocalStream = null;
  var videoCallConversationId = null;
  var videoCallRemoteUserId = null;
  var videoCallPendingIncoming = null;
  var videoCallQueuedIceCandidates = [];
  var videoCallRole = null;
  var videoCallMicEnabled = true;
  var videoCallCameraEnabled = true;
  var videoCallIsEnding = false;
  var videoCallConnectedNotified = false;
  var messageNotificationAudio = new Audio("./sounds/sms.mp3");
  messageNotificationAudio.preload = "auto";
  messageNotificationAudio.volume = 0.7;
  var notificationSoundReady = false;
  var notificationSoundUnlocking = false;
  async function unlockNotificationSound() {
    if (notificationSoundReady || notificationSoundUnlocking) return;
    notificationSoundUnlocking = true;
    try {
      messageNotificationAudio.pause();
      messageNotificationAudio.currentTime = 0;
      await messageNotificationAudio.play();
      messageNotificationAudio.pause();
      messageNotificationAudio.currentTime = 0;
      notificationSoundReady = true;
      console.log("Bildirishnoma ovozi tayyor!");
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.warn("Ovozga ruxsat berilmadi:", error);
      }
    } finally {
      notificationSoundUnlocking = false;
    }
  }
  function playMessageNotificationSound() {
    if (!notificationSoundReady) return;
    messageNotificationAudio.currentTime = 0;
    messageNotificationAudio.play().catch((error) => {
      console.warn("Xabar ovozida xatolik:", error);
    });
  }
  document.addEventListener(
    "pointerdown",
    unlockNotificationSound,
    { once: true }
  );
  document.addEventListener(
    "keydown",
    unlockNotificationSound,
    { once: true }
  );
  var pushNotificationsInitialized = false;
  async function initializePushNotifications() {
    if (!Capacitor.isNativePlatform()) return;
    if (!state.isAuthenticated || !state.currentUser) return;
    if (pushNotificationsInitialized) return;
    pushNotificationsInitialized = true;
    try {
      await PushNotifications.addListener("registration", async (token) => {
        console.log("FCM token olindi.");
        try {
          await apiRequest("/api/push-token", {
            method: "POST",
            body: { token: token.value }
          });
          console.log("Push token serverga saqlandi.");
        } catch (error) {
          console.error("Push tokenni saqlash xatosi:", error);
        }
      });
      await PushNotifications.addListener("registrationError", (error) => {
        console.error("FCM registration xatosi:", error);
      });
      await PushNotifications.addListener("pushNotificationReceived", (notification) => {
        console.log("Push xabar olindi:", notification);
      });
      await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        console.log("Push bosildi:", action);
      });
      let permission = await PushNotifications.checkPermissions();
      if (permission.receive === "prompt") {
        permission = await PushNotifications.requestPermissions();
      }
      if (permission.receive !== "granted") {
        pushNotificationsInitialized = false;
        console.warn("Bildirishnoma ruxsati berilmagan.");
        return;
      }
      await PushNotifications.createChannel({
        id: "chat_messages_v2",
        name: "ChatMe xabarlari",
        description: "Yangi xabarlar haqida bildirishnomalar",
        importance: 5,
        sound: "sms",
        vibration: true
      });
      await PushNotifications.register();
      console.log("FCM ro'yxatdan o'tkazish boshlandi.");
    } catch (error) {
      pushNotificationsInitialized = false;
      console.error("Push ishga tushmadi:", error);
    }
  }
  function initializeSocketConnection() {
    if (!state.isAuthenticated || !state.currentUser) {
      console.warn("Socket ulanishi uchun foydalanuvchi tizimga kirmagan.");
      return;
    }
    if (muloqSocket) {
      if (muloqSocket.connected || muloqSocket.active) {
        return;
      }
      muloqSocket.connect();
      return;
    }
    if (typeof io !== "function") {
      console.error("Socket.IO kutubxonasi yuklanmagan!");
      return;
    }
    muloqSocket = io(APP_CONFIG.apiBaseUrl, {
      withCredentials: true,
      // Vercel uchun WebSocket transporti
      transports: ["websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1e3,
      reconnectionDelayMax: 5e3
    });
    muloqSocket.on("connect", async () => {
      console.log("Muloq Socket.IO ulandi:", muloqSocket.id);
      if (!state.isAuthenticated) return;
      await loadUsersFromServer();
      await loadConversationsFromServer();
      const selectedUser = getSelectedUser();
      if (selectedUser?.id) {
        try {
          const conversation = await ensureServerConversation(
            selectedUser.id
          );
          if (conversation?.serverId) {
            muloqSocket.emit(
              "conversation:join",
              conversation.serverId
            );
          }
        } catch (error) {
          console.error(
            "Suhbat xonasiga ulanish xatosi:",
            error
          );
        }
      }
    });
    muloqSocket.on("user:created", (data) => {
      if (!data?.user || !state.currentUser) return;
      let newUser;
      try {
        newUser = normalizeUserResponse(data.user);
      } catch (error) {
        console.error("Yangi foydalanuvchini o'qish xatosi:", error);
        return;
      }
      if (!newUser.id) return;
      if (String(newUser.id) === String(state.currentUser.id)) {
        return;
      }
      if (state.blockedUsers.some(
        (id) => String(id) === String(newUser.id)
      )) {
        return;
      }
      const existingIndex = state.users.findIndex(
        (user) => String(user.id) === String(newUser.id)
      );
      if (existingIndex !== -1) {
        state.users[existingIndex] = {
          ...state.users[existingIndex],
          ...newUser
        };
      } else {
        state.users.unshift(newUser);
      }
      renderPeople();
      renderOnlineUsers();
      renderChats();
      saveState();
      console.log(
        "Yangi foydalanuvchi avtomatik qo'shildi:",
        newUser.name
      );
    });
    muloqSocket.on("user:status", (data) => {
      if (!data || !data.userId) return;
      const user = state.users.find(
        (item) => String(item.id) === String(data.userId)
      );
      if (!user) return;
      user.online = Boolean(data.online);
      user.lastSeen = data.lastSeen || null;
      renderPeople();
      renderChats();
      const selectedUser = getSelectedUser();
      if (String(selectedUser?.id) === String(data.userId)) {
        DOM.chatUserStatus.textContent = user.online ? "Online" : "Offline";
        DOM.chatOnlineIndicator.hidden = !user.online;
        renderProfile(user);
      }
      console.log(
        "Foydalanuvchi holati o'zgardi:",
        user.name,
        user.online ? "ONLINE" : "OFFLINE"
      );
    });
    muloqSocket.on("face-chat:video-ready", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: yangi video taklifi:", data);
      await loadConversationsFromServer();
      const sender = state.users.find(
        (user) => String(user.id) === String(data.senderId)
      );
      showNotification(
        `${sender?.name || "Foydalanuvchi"} sizga Face-to-Chat videosini yubordi!`,
        "success"
      );
      renderChats();
      if (String(state.selectedUserId) === String(data.senderId)) {
        clearFaceChatVideoElements();
        await refreshFaceChatPanel(data.senderId);
      }
    });
    muloqSocket.on("face-chat:video-viewed", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: video ko'rildi:", data);
      if (!state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await refreshFaceChatPanel(state.selectedUserId);
        showNotification("Suhbatdoshingiz videongizni ko'rdi.", "success");
      }
    });
    muloqSocket.on("face-chat:consent-updated", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: rozilik yangilandi:", data);
      if (!state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await refreshFaceChatPanel(state.selectedUserId);
        showNotification("Suhbatdoshingiz tanishishni davom ettirishga rozilik berdi.", "success");
      }
    });
    muloqSocket.on("face-chat:unlocked", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: chat ochildi:", data);
      if (!state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await playFaceChatUnlockAnimation(
          state.selectedUserId,
          data.conversationId
        );
      }
    });
    muloqSocket.on("face-chat:expired", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: taklif muddati tugadi:", data);
      if (!state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await refreshFaceChatPanel(state.selectedUserId);
        showNotification("Face-to-Chat taklifining 24 soatlik muddati tugadi.", "error");
      }
    });
    muloqSocket.on("face-chat:restarted", async (data) => {
      if (!data?.conversationId || !state.currentUser || !state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await refreshFaceChatPanel(state.selectedUserId);
        showNotification("Yangi Face-to-Chat taklifi yuborildi.", "success");
      }
    });
    muloqSocket.on("face-chat:declined", async (data) => {
      if (!data?.conversationId || !state.currentUser) return;
      console.log("FACE-TO-CHAT: taklif rad etildi:", data);
      if (!state.selectedUserId) return;
      const conversation = getConversation(state.selectedUserId);
      if (String(conversation?.serverId) === String(data.conversationId)) {
        await refreshFaceChatPanel(state.selectedUserId);
        showNotification("Face-to-Chat taklifi rad etildi.", "error");
      }
    });
    muloqSocket.on("message:new", (message) => {
      console.log("YANGI XABAR KELDI:", message);
      handleIncomingSocketMessage(message);
    });
    muloqSocket.on("message:sent", (message) => {
      console.log("Xabar serverga yuborildi:", message);
    });
    muloqSocket.on("message:read", (data) => {
      if (!data || !Array.isArray(data.messageIds)) return;
      const readIds = new Set(data.messageIds.map(String));
      Object.keys(state.messages).forEach((userId) => {
        state.messages[userId] = (state.messages[userId] || []).map((message) => {
          const messageId = String(
            message.id || message._id || ""
          );
          if (readIds.has(messageId) && String(message.senderId) === String(state.currentUser?.id)) {
            return {
              ...message,
              isRead: true,
              status: "read",
              readAt: data.readAt || (/* @__PURE__ */ new Date()).toISOString()
            };
          }
          return message;
        });
      });
      renderMessages();
      renderChats();
      saveState();
      console.log("Xabarlar o'qildi:", data.messageIds);
    });
    muloqSocket.on("message:deleted", (data) => {
      if (!data || !Array.isArray(data.messageIds)) return;
      const deletedIds = new Set(data.messageIds.map(String));
      Object.keys(state.messages).forEach((userId) => {
        state.messages[userId] = (state.messages[userId] || []).filter(
          (message) => !deletedIds.has(
            String(message.id || message._id || "")
          )
        );
      });
      if (Array.isArray(state.selectedMessageIds)) {
        state.selectedMessageIds = state.selectedMessageIds.filter(
          (id) => !deletedIds.has(String(id))
        );
      }
      renderMessages();
      renderChats();
      saveState();
      console.log(
        "Xabarlar ikkala tomondan o'chirildi:",
        data.messageIds
      );
    });
    muloqSocket.on("video-call:incoming", (data) => {
      if (!data?.conversationId || !data?.callerId) return;
      if (videoCallConversationId || videoCallPendingIncoming) {
        muloqSocket.emit("video-call:decline", {
          conversationId: data.conversationId
        });
        return;
      }
      videoCallPendingIncoming = {
        conversationId: String(data.conversationId),
        callerId: String(data.callerId)
      };
      const caller = state.users.find(
        (user) => String(user.id) === String(data.callerId)
      );
      videoCallRingtoneStart();
      videoCallShowModal();
      DOM.videoCallTitle.textContent = "Kiruvchi video qo'ng'iroq";
      DOM.videoCallAcceptButton.hidden = false;
      DOM.videoCallDeclineButton.hidden = false;
      DOM.videoCallEndButton.hidden = true;
      videoCallSetStatus(
        (caller?.name || "Suhbatdoshingiz") + " sizga qo'ng'iroq qilmoqda."
      );
      showNotification("Sizga video qo'ng'iroq kelmoqda.", "success");
    });
    muloqSocket.on("video-call:ringing", (data) => {
      if (String(data?.conversationId) !== String(videoCallConversationId)) return;
      videoCallSetStatus("Chaqiruv yuborildi. Javob kutilmoqda...");
    });
    muloqSocket.on("video-call:accepted", async (data) => {
      if (String(data?.conversationId) !== String(videoCallConversationId) || videoCallRole !== "caller") return;
      videoCallSetStatus("Qo'ng'iroq qabul qilindi. Ulanmoqda...");
      await videoCallCreateOffer();
    });
    muloqSocket.on("video-call:signal", (data) => {
      videoCallHandleSignal(data);
    });
    muloqSocket.on("video-call:declined", async (data) => {
      const eventId = String(data?.conversationId);
      const activeId = String(videoCallConversationId);
      const pendingId = String(videoCallPendingIncoming?.conversationId);
      if (eventId !== activeId && eventId !== pendingId) return;
      await videoCallEnd(false);
      showNotification("Suhbatdoshingiz qo'ng'iroqni rad etdi.", "error");
    });
    muloqSocket.on("video-call:no-answer", async (data) => {
      const eventId = String(data?.conversationId);
      const activeId = String(videoCallConversationId);
      const pendingId = String(videoCallPendingIncoming?.conversationId);
      if (eventId !== activeId && eventId !== pendingId) return;
      await videoCallEnd(false);
      showNotification("Qo'ng'iroqqa javob berilmadi.", "error");
    });
    muloqSocket.on("video-call:missed", async (data) => {
      if (String(data?.conversationId) === String(videoCallPendingIncoming?.conversationId)) {
        await videoCallEnd(false);
      }
      showNotification("Sizga o'tkazib yuborilgan video qo'ng'iroq bor.", "success");
    });
    muloqSocket.on("video-call:ended", async (data) => {
      const eventId = String(data?.conversationId);
      const activeId = String(videoCallConversationId);
      const pendingId = String(videoCallPendingIncoming?.conversationId);
      if (eventId !== activeId && eventId !== pendingId) return;
      await videoCallEnd(false);
      showNotification("Video qo'ng'iroq tugatildi.", "success");
    });
    muloqSocket.on("video-call:error", async (data) => {
      const message = data?.message || "Video qo'ng'iroqda xatolik yuz berdi.";
      if (videoCallConversationId) {
        await videoCallEnd(false);
      }
      showNotification(message, "error");
    });
    muloqSocket.on("connect_error", (error) => {
      console.error("SOCKET CONNECT XATOSI:", error.message, error);
    });
    muloqSocket.on("disconnect", (reason) => {
      console.log("Socket uzildi:", reason);
    });
  }
  var videoCallRingtoneContext = null;
  var videoCallRingtoneInterval = null;
  var videoCallRingtoneTimeouts = [];
  async function videoCallRingtoneUnlock() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!videoCallRingtoneContext) {
        videoCallRingtoneContext = new AudioContextClass();
      }
      if (videoCallRingtoneContext.state === "suspended") {
        await videoCallRingtoneContext.resume();
      }
      if (videoCallPendingIncoming && videoCallRingtoneInterval === null && videoCallRingtoneContext.state === "running") {
        videoCallRingtoneStart();
      }
    } catch (error) {
      console.warn("Audio tizimini faollashtirib bo'lmadi:", error);
    }
  }
  document.addEventListener(
    "pointerdown",
    videoCallRingtoneUnlock,
    { passive: true }
  );
  document.addEventListener(
    "keydown",
    videoCallRingtoneUnlock
  );
  async function videoCallRingtoneStart() {
    if (videoCallRingtoneInterval !== null) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!videoCallRingtoneContext) {
        videoCallRingtoneContext = new AudioContextClass();
      }
      const context = videoCallRingtoneContext;
      if (context.state === "suspended") {
        await context.resume();
      }
      if (videoCallRingtoneInterval !== null) return;
      const playBeep = () => {
        if (context.state !== "running") return;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const now = context.currentTime;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(1e-4, now);
        gain.gain.exponentialRampToValueAtTime(0.16, now + 0.03);
        gain.gain.setValueAtTime(0.16, now + 0.22);
        gain.gain.exponentialRampToValueAtTime(1e-4, now + 0.32);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.34);
      };
      const ringOnce = () => {
        playBeep();
        videoCallRingtoneTimeouts.push(
          setTimeout(playBeep, 420)
        );
      };
      ringOnce();
      videoCallRingtoneInterval = setInterval(ringOnce, 1800);
    } catch (error) {
      console.warn("Qo'ng'iroq ovozini ishga tushirib bo'lmadi:", error);
    }
  }
  function videoCallRingtoneStop() {
    if (videoCallRingtoneInterval !== null) {
      clearInterval(videoCallRingtoneInterval);
      videoCallRingtoneInterval = null;
    }
    videoCallRingtoneTimeouts.forEach(clearTimeout);
    videoCallRingtoneTimeouts = [];
  }
  function videoCallShowModal() {
    DOM.videoCallModal.hidden = false;
    DOM.videoCallAcceptButton.hidden = true;
    DOM.videoCallDeclineButton.hidden = true;
    DOM.videoCallEndButton.hidden = false;
    DOM.videoCallMicButton.disabled = false;
    DOM.videoCallCameraButton.disabled = false;
    DOM.videoCallMicButton.innerHTML = '<i class="fa-solid fa-microphone"></i> Mikrofon';
    DOM.videoCallCameraButton.innerHTML = '<i class="fa-solid fa-video"></i> Kamera';
  }
  function videoCallSetStatus(message) {
    DOM.videoCallStatus.textContent = message;
  }
  async function videoCallGetMedia() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Bu qurilmada kamera yoki mikrofon ishlamayapti.");
    }
    return navigator.mediaDevices.getUserMedia({
      audio: true,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 24, max: 30 }
      }
    });
  }
  function videoCallCreatePeerConnection() {
    if (videoCallPeerConnection) {
      videoCallPeerConnection.close();
    }
    videoCallPeerConnection = new RTCPeerConnection({
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
      ]
    });
    videoCallLocalStream.getTracks().forEach((track) => {
      videoCallPeerConnection.addTrack(track, videoCallLocalStream);
    });
    videoCallPeerConnection.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        DOM.videoCallRemoteVideo.srcObject = event.streams[0];
        DOM.videoCallPlaceholder.hidden = true;
        DOM.videoCallRemoteVideo.play().catch(() => {
        });
        videoCallSetStatus("Suhbatdoshingiz bilan bog'landingiz.");
      }
    };
    videoCallPeerConnection.onicecandidate = (event) => {
      if (!event.candidate || !muloqSocket?.connected) return;
      muloqSocket.emit("video-call:signal", {
        conversationId: videoCallConversationId,
        signalType: "ice-candidate",
        signal: event.candidate
      });
    };
    videoCallPeerConnection.onconnectionstatechange = () => {
      const connectionState = videoCallPeerConnection?.connectionState;
      if (connectionState === "connected") {
        if (!videoCallConnectedNotified && muloqSocket?.connected) {
          videoCallConnectedNotified = true;
          muloqSocket.emit("video-call:connected", {
            conversationId: videoCallConversationId
          });
        }
        videoCallSetStatus("Video qo'ng'iroq davom etmoqda.");
      } else if (connectionState === "connecting") {
        videoCallSetStatus("Ulanmoqda...");
      } else if (connectionState === "failed") {
        showNotification("Video ulanish amalga oshmadi.", "error");
        videoCallEnd(true);
      } else if (connectionState === "disconnected") {
        videoCallSetStatus("Aloqa uzildi. Qayta ulanish kutilmoqda...");
      }
    };
    DOM.videoCallLocalVideo.srcObject = videoCallLocalStream;
    DOM.videoCallLocalVideo.play().catch((error) => {
      console.warn("Mahalliy video avtomatik ijro etilmadi:", error);
    });
    DOM.videoCallPlaceholder.hidden = false;
  }
  async function videoCallFlushIceCandidates() {
    if (!videoCallPeerConnection?.remoteDescription) return;
    const candidates = videoCallQueuedIceCandidates.splice(0);
    for (const candidate of candidates) {
      try {
        await videoCallPeerConnection.addIceCandidate(
          new RTCIceCandidate(candidate)
        );
      } catch (error) {
        console.warn("ICE candidate qo'shilmadi:", error);
      }
    }
  }
  async function videoCallHandleSignal(data) {
    if (!data || String(data.conversationId) !== String(videoCallConversationId) || !videoCallPeerConnection) {
      return;
    }
    try {
      if (data.signalType === "offer" && videoCallRole === "callee") {
        await videoCallPeerConnection.setRemoteDescription(
          new RTCSessionDescription(data.signal)
        );
        await videoCallFlushIceCandidates();
        const answer = await videoCallPeerConnection.createAnswer();
        await videoCallPeerConnection.setLocalDescription(answer);
        muloqSocket.emit("video-call:signal", {
          conversationId: videoCallConversationId,
          signalType: "answer",
          signal: videoCallPeerConnection.localDescription
        });
      } else if (data.signalType === "answer" && videoCallRole === "caller") {
        await videoCallPeerConnection.setRemoteDescription(
          new RTCSessionDescription(data.signal)
        );
        await videoCallFlushIceCandidates();
      } else if (data.signalType === "ice-candidate") {
        if (!videoCallPeerConnection.remoteDescription) {
          videoCallQueuedIceCandidates.push(data.signal);
        } else {
          await videoCallPeerConnection.addIceCandidate(
            new RTCIceCandidate(data.signal)
          );
        }
      }
    } catch (error) {
      console.error("WebRTC signal xatosi:", error);
      showNotification("Video ulanishida xatolik yuz berdi.", "error");
    }
  }
  async function videoCallCreateOffer() {
    if (!videoCallPeerConnection) return;
    try {
      const offer = await videoCallPeerConnection.createOffer();
      await videoCallPeerConnection.setLocalDescription(offer);
      muloqSocket.emit("video-call:signal", {
        conversationId: videoCallConversationId,
        signalType: "offer",
        signal: videoCallPeerConnection.localDescription
      });
      videoCallSetStatus("Suhbatdoshingizga ulanmoqda...");
    } catch (error) {
      console.error("WebRTC offer xatosi:", error);
      showNotification("Qo'ng'iroqni ulashda xatolik.", "error");
      videoCallEnd(true);
    }
  }
  async function videoCallStart() {
    videoCallConnectedNotified = false;
    if (videoCallConversationId) {
      showNotification("Video qo'ng'iroq allaqachon faol.", "error");
      return;
    }
    const selectedUser = getSelectedUser();
    if (!selectedUser?.id) {
      showNotification("Avval suhbatdoshni tanlang.", "error");
      return;
    }
    if (!muloqSocket?.connected) {
      showNotification("Serverga ulanish kutilmoqda. Qayta urinib ko'ring.", "error");
      return;
    }
    let conversation;
    try {
      conversation = await ensureServerConversation(selectedUser.id);
      if (!conversation?.serverId) {
        throw new Error("Suhbat topilmadi.");
      }
      const result = await apiRequest(
        "/api/face-chat/" + encodeURIComponent(conversation.serverId) + "/status"
      );
      if (result?.faceChat?.status !== "unlocked") {
        throw new Error("Avval ikkala tomon Face-to-Chat tanishuviga rozilik berishi kerak.");
      }
      videoCallConversationId = String(conversation.serverId);
      videoCallRemoteUserId = String(selectedUser.id);
      videoCallRole = "caller";
      videoCallQueuedIceCandidates = [];
      videoCallIsEnding = false;
      videoCallShowModal();
      DOM.videoCallTitle.textContent = "Video qo'ng'iroq";
      videoCallSetStatus("Kamera va mikrofon ishga tushirilmoqda...");
      videoCallLocalStream = await videoCallGetMedia();
      videoCallCreatePeerConnection();
      videoCallSetStatus("Suhbatdoshingiz chaqirilmoqda...");
      muloqSocket.emit("video-call:invite", {
        conversationId: videoCallConversationId
      });
    } catch (error) {
      console.error("Video qo'ng'iroqni boshlash xatosi:", error);
      await videoCallEnd(false);
      showNotification(
        error.message || "Video qo'ng'iroqni boshlash imkonsiz.",
        "error"
      );
    }
  }
  async function videoCallAcceptIncoming() {
    const incoming = videoCallPendingIncoming;
    if (!incoming || !muloqSocket?.connected) return;
    videoCallRingtoneStop();
    try {
      videoCallConversationId = String(incoming.conversationId);
      videoCallRemoteUserId = String(incoming.callerId);
      videoCallRole = "callee";
      videoCallQueuedIceCandidates = [];
      videoCallIsEnding = false;
      videoCallConnectedNotified = false;
      videoCallSetStatus("Kamera va mikrofon ishga tushirilmoqda...");
      videoCallLocalStream = await videoCallGetMedia();
      videoCallCreatePeerConnection();
      muloqSocket.emit("video-call:accept", {
        conversationId: videoCallConversationId
      });
      DOM.videoCallAcceptButton.hidden = true;
      DOM.videoCallDeclineButton.hidden = true;
      DOM.videoCallEndButton.hidden = false;
      videoCallSetStatus("Qo'ng'iroqqa ulanmoqda...");
    } catch (error) {
      console.error("Qo'ng'iroqni qabul qilish xatosi:", error);
      muloqSocket.emit("video-call:decline", {
        conversationId: incoming.conversationId
      });
      await videoCallEnd(false);
      showNotification(
        error.message || "Kamera yoki mikrofonni ishga tushirib bo'lmadi.",
        "error"
      );
    }
  }
  function videoCallDeclineIncoming() {
    videoCallRingtoneStop();
    const incoming = videoCallPendingIncoming;
    if (incoming && muloqSocket?.connected) {
      muloqSocket.emit("video-call:decline", {
        conversationId: incoming.conversationId
      });
    }
    videoCallPendingIncoming = null;
    videoCallEnd(false);
  }
  async function videoCallEnd(notifyPeer = true) {
    videoCallRingtoneStop();
    if (videoCallIsEnding) return;
    videoCallIsEnding = true;
    const conversationId = videoCallConversationId;
    if (notifyPeer && conversationId && muloqSocket?.connected) {
      muloqSocket.emit("video-call:end", { conversationId });
    }
    if (videoCallPeerConnection) {
      videoCallPeerConnection.ontrack = null;
      videoCallPeerConnection.onicecandidate = null;
      videoCallPeerConnection.onconnectionstatechange = null;
      videoCallPeerConnection.close();
      videoCallPeerConnection = null;
    }
    if (videoCallLocalStream) {
      videoCallLocalStream.getTracks().forEach((track) => track.stop());
      videoCallLocalStream = null;
    }
    DOM.videoCallLocalVideo.srcObject = null;
    DOM.videoCallRemoteVideo.srcObject = null;
    DOM.videoCallPlaceholder.hidden = false;
    DOM.videoCallModal.hidden = true;
    DOM.videoCallAcceptButton.hidden = true;
    DOM.videoCallDeclineButton.hidden = true;
    videoCallConversationId = null;
    videoCallRemoteUserId = null;
    videoCallPendingIncoming = null;
    videoCallQueuedIceCandidates = [];
    videoCallRole = null;
    videoCallConnectedNotified = false;
    videoCallMicEnabled = true;
    videoCallCameraEnabled = true;
    videoCallIsEnding = false;
  }
  var APP_CONFIG = {
    apiBaseUrl: window.location.protocol === "capacitor:" || window.location.protocol === "https:" && window.location.hostname === "localhost" ? "https://chatme-bice.vercel.app" : window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost" ? "http://127.0.0.1:5000" : window.location.origin,
    storageKey: "muloq_frontend_v1",
    maxMessageLength: 5e3,
    maxImageSize: 4 * 1024 * 1024,
    defaultAvatar: "https://placehold.co/100x100/e9e5ff/7357f5?text=User",
    endpoints: {
      register: "/api/auth/register",
      registerStart: "/api/auth/register/start",
      registerComplete: "/api/auth/register/complete",
      passwordForgot: "/api/auth/password/forgot",
      passwordReset: "/api/auth/password/reset",
      login: "/api/auth/login",
      me: "/api/auth/me",
      logout: "/api/auth/logout"
    }
  };
  var EMOJI_LIST = {
    faces: [
      "\u{1F600}",
      "\u{1F603}",
      "\u{1F604}",
      "\u{1F601}",
      "\u{1F606}",
      "\u{1F605}",
      "\u{1F602}",
      "\u{1F923}",
      "\u{1F60A}",
      "\u{1F607}",
      "\u{1F642}",
      "\u{1F643}",
      "\u{1F609}",
      "\u{1F60D}",
      "\u{1F970}",
      "\u{1F618}",
      "\u{1F617}",
      "\u{1F619}",
      "\u{1F61A}",
      "\u{1F60B}",
      "\u{1F61B}",
      "\u{1F61C}",
      "\u{1F92A}",
      "\u{1F61D}",
      "\u{1F917}",
      "\u{1F92D}",
      "\u{1F92B}",
      "\u{1F914}",
      "\u{1FAE1}",
      "\u{1F60E}",
      "\u{1F913}",
      "\u{1F973}",
      "\u{1F60F}",
      "\u{1F612}",
      "\u{1F614}",
      "\u{1F622}",
      "\u{1F62D}",
      "\u{1F621}",
      "\u{1F92C}",
      "\u{1F631}",
      "\u{1F634}",
      "\u{1F924}",
      "\u{1F971}",
      "\u{1F637}",
      "\u{1F912}",
      "\u{1F915}",
      "\u{1F92E}",
      "\u{1F927}",
      "\u{1F607}",
      "\u{1F97A}",
      "\u{1F624}",
      "\u{1F633}",
      "\u{1F976}",
      "\u{1F975}",
      "\u{1F92F}",
      "\u{1F635}"
    ],
    hearts: [
      "\u2764\uFE0F",
      "\u{1F9E1}",
      "\u{1F49B}",
      "\u{1F49A}",
      "\u{1F499}",
      "\u{1F49C}",
      "\u{1F5A4}",
      "\u{1F90D}",
      "\u{1F90E}",
      "\u{1F494}",
      "\u2763\uFE0F",
      "\u{1F495}",
      "\u{1F49E}",
      "\u{1F493}",
      "\u{1F497}",
      "\u{1F496}",
      "\u{1F498}",
      "\u{1F49D}",
      "\u{1F49F}",
      "\u2665\uFE0F",
      "\u{1F48C}",
      "\u{1F48B}",
      "\u{1F491}",
      "\u{1F48F}"
    ],
    hands: [
      "\u{1F44B}",
      "\u{1F91A}",
      "\u{1F590}\uFE0F",
      "\u270B",
      "\u{1F596}",
      "\u{1F44C}",
      "\u{1F90C}",
      "\u{1F90F}",
      "\u270C\uFE0F",
      "\u{1F91E}",
      "\u{1FAF0}",
      "\u{1F91F}",
      "\u{1F918}",
      "\u{1F919}",
      "\u{1F448}",
      "\u{1F449}",
      "\u{1F446}",
      "\u{1F447}",
      "\u261D\uFE0F",
      "\u{1F44D}",
      "\u{1F44E}",
      "\u270A",
      "\u{1F44A}",
      "\u{1F91B}",
      "\u{1F91C}",
      "\u{1F44F}",
      "\u{1F64C}",
      "\u{1F450}",
      "\u{1F932}",
      "\u{1F64F}",
      "\u{1F4AA}",
      "\u{1FAF6}"
    ],
    animals: [
      "\u{1F436}",
      "\u{1F431}",
      "\u{1F42D}",
      "\u{1F439}",
      "\u{1F430}",
      "\u{1F98A}",
      "\u{1F43B}",
      "\u{1F43C}",
      "\u{1F428}",
      "\u{1F42F}",
      "\u{1F981}",
      "\u{1F42E}",
      "\u{1F437}",
      "\u{1F438}",
      "\u{1F435}",
      "\u{1F414}",
      "\u{1F427}",
      "\u{1F426}",
      "\u{1F986}",
      "\u{1F985}",
      "\u{1F989}",
      "\u{1F98B}",
      "\u{1F40C}",
      "\u{1F422}",
      "\u{1F40D}",
      "\u{1F98E}",
      "\u{1F419}",
      "\u{1F980}",
      "\u{1F42C}",
      "\u{1F433}",
      "\u{1F988}",
      "\u{1F418}"
    ],
    food: [
      "\u{1F34E}",
      "\u{1F350}",
      "\u{1F34A}",
      "\u{1F34B}",
      "\u{1F34C}",
      "\u{1F349}",
      "\u{1F347}",
      "\u{1F353}",
      "\u{1FAD0}",
      "\u{1F352}",
      "\u{1F351}",
      "\u{1F96D}",
      "\u{1F34D}",
      "\u{1F965}",
      "\u{1F95D}",
      "\u{1F345}",
      "\u{1F951}",
      "\u{1F966}",
      "\u{1F955}",
      "\u{1F33D}",
      "\u{1F336}\uFE0F",
      "\u{1F952}",
      "\u{1F354}",
      "\u{1F35F}",
      "\u{1F355}",
      "\u{1F32D}",
      "\u{1F96A}",
      "\u{1F32E}",
      "\u{1F32F}",
      "\u{1F35C}",
      "\u{1F35D}",
      "\u{1F370}",
      "\u{1F382}",
      "\u{1F369}",
      "\u{1F36A}",
      "\u{1F36B}",
      "\u{1F37F}",
      "\u2615",
      "\u{1F9C3}",
      "\u{1F964}"
    ],
    activities: [
      "\u26BD",
      "\u{1F3C0}",
      "\u{1F3C8}",
      "\u26BE",
      "\u{1F3BE}",
      "\u{1F3D0}",
      "\u{1F3D3}",
      "\u{1F3F8}",
      "\u{1F94A}",
      "\u{1F94B}",
      "\u{1F3AF}",
      "\u{1F3AE}",
      "\u{1F3B2}",
      "\u{1F3B8}",
      "\u{1F3B9}",
      "\u{1F3A4}",
      "\u{1F3A7}",
      "\u{1F3AC}",
      "\u{1F3A8}",
      "\u{1F3AD}",
      "\u{1F3C6}",
      "\u{1F947}",
      "\u{1F389}",
      "\u{1F38A}"
    ],
    travel: [
      "\u{1F697}",
      "\u{1F695}",
      "\u{1F68C}",
      "\u{1F68E}",
      "\u{1F3CE}\uFE0F",
      "\u{1F693}",
      "\u{1F691}",
      "\u{1F692}",
      "\u{1F6B2}",
      "\u{1F6F5}",
      "\u{1F3CD}\uFE0F",
      "\u2708\uFE0F",
      "\u{1F680}",
      "\u{1F681}",
      "\u{1F6A2}",
      "\u26F5",
      "\u{1F686}",
      "\u{1F689}",
      "\u{1F3E0}",
      "\u{1F3E1}",
      "\u{1F3D6}\uFE0F",
      "\u{1F3DD}\uFE0F",
      "\u{1F30D}",
      "\u{1F308}"
    ],
    objects: [
      "\u231A",
      "\u{1F4F1}",
      "\u{1F4BB}",
      "\u2328\uFE0F",
      "\u{1F5A5}\uFE0F",
      "\u{1F4F7}",
      "\u{1F4F8}",
      "\u{1F4A1}",
      "\u{1F526}",
      "\u{1F4DA}",
      "\u{1F4D6}",
      "\u270F\uFE0F",
      "\u{1F4DD}",
      "\u{1F4CC}",
      "\u{1F4CD}",
      "\u{1F511}",
      "\u{1F512}",
      "\u{1F514}",
      "\u{1F381}",
      "\u{1F48E}",
      "\u{1F4B0}",
      "\u{1F4B5}",
      "\u{1F4E6}",
      "\u{1F6CD}\uFE0F"
    ]
  };
  function renderEmojiCategory(category = "faces") {
    if (!DOM.emojiGrid) return;
    const emojis = EMOJI_LIST[category] || EMOJI_LIST.faces;
    DOM.emojiGrid.innerHTML = emojis.map((emoji) => `
        <button
            type="button"
            class="emoji-item"
            data-emoji="${emoji}"
            aria-label="${emoji}"
        >${emoji}</button>
    `).join("");
    DOM.emojiCategories?.querySelectorAll("[data-category]").forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.category === category
      );
    });
  }
  function toggleEmojiPicker() {
    if (!DOM.emojiPicker) return;
    DOM.emojiPicker.hidden = !DOM.emojiPicker.hidden;
    if (!DOM.emojiPicker.hidden) {
      renderEmojiCategory("faces");
    }
  }
  function insertSelectedEmoji(emoji) {
    const input = DOM.messageInput;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const currentText = input.value;
    input.value = currentText.slice(0, start) + emoji + currentText.slice(end);
    const cursorPosition = start + emoji.length;
    input.focus();
    input.setSelectionRange(cursorPosition, cursorPosition);
    updateComposerState();
  }
  var REGION_DISTRICTS = {
    "Qoraqalpog'iston": [
      "Nukus",
      "Amudaryo",
      "Beruniy",
      "Bo'zatov",
      "Qorao'zak",
      "Kegeyli",
      "Qo'ng'irot",
      "Qanliko'l",
      "Mo'ynoq",
      "Nukus tumani",
      "Taxiatosh",
      "Taxtako'pir",
      "To'rtko'l",
      "Xo'jayli",
      "Chimboy",
      "Shumanay",
      "Ellikkala"
    ],
    "Andijon": [
      "Andijon shahri",
      "Xonobod",
      "Oltinko'l",
      "Andijon",
      "Baliqchi",
      "Bo'ston",
      "Buloqboshi",
      "Jalaquduq",
      "Izboskan",
      "Ulug'nor",
      "Qo'rg'ontepa",
      "Asaka",
      "Marhamat",
      "Shahrixon",
      "Paxtaobod",
      "Xo'jaobod"
    ],
    "Buxoro": [
      "Buxoro shahri",
      "Kogon shahri",
      "Olot",
      "Buxoro",
      "Vobkent",
      "G'ijduvon",
      "Kogon",
      "Qorako'l",
      "Qorovulbozor",
      "Peshku",
      "Romitan",
      "Jondor",
      "Shofirkon"
    ],
    "Jizzax": [
      "Jizzax shahri",
      "Arnasoy",
      "Baxmal",
      "G'allaorol",
      "Sharof Rashidov",
      "Do'stlik",
      "Zomin",
      "Zarbdor",
      "Mirzacho'l",
      "Zafarobod",
      "Paxtakor",
      "Forish",
      "Yangiobod"
    ],
    "Qashqadaryo": [
      "Qarshi shahri",
      "Shahrisabz shahri",
      "Ko'kdala",
      "G'uzor",
      "Dehqonobod",
      "Qamashi",
      "Qarshi",
      "Koson",
      "Kitob",
      "Mirishkor",
      "Muborak",
      "Nishon",
      "Kasbi",
      "Chiroqchi",
      "Shahrisabz",
      "Yakkabog'"
    ],
    "Navoiy": [
      "Navoiy shahri",
      "Zarafshon",
      "G'ozg'on",
      "Konimex",
      "Qiziltepa",
      "Navbahor",
      "Karmana",
      "Nurota",
      "Tomdi",
      "Uchquduq",
      "Xatirchi"
    ],
    "Namangan": [
      "Namangan shahri",
      "Davlatobod",
      "Yangi Namangan",
      "Mingbuloq",
      "Kosonsoy",
      "Namangan tumani",
      "Norin",
      "Pop",
      "To'raqo'rg'on",
      "Uychi",
      "Uchqo'rg'on",
      "Chortoq",
      "Chust",
      "Yangiqo'rg'on"
    ],
    "Samarqand": [
      "Samarqand shahri",
      "Kattaqo'rg'on shahri",
      "Oqdaryo",
      "Bulung'ur",
      "Jomboy",
      "Ishtixon",
      "Kattaqo'rg'on tumani",
      "Qo'shrabot",
      "Narpay",
      "Payariq",
      "Pastdarg'om",
      "Paxtachi",
      "Samarqand tumani",
      "Nurobod",
      "Urgut",
      "Tayloq"
    ],
    "Surxondaryo": [
      "Termiz shahri",
      "Oltinsoy",
      "Angor",
      "Bandixon",
      "Boysun",
      "Muzrabot",
      "Denov",
      "Jarqo'rg'on",
      "Qumqo'rg'on",
      "Qiziriq",
      "Sariosiyo",
      "Termiz tumani",
      "Uzun",
      "Sherobod",
      "Sho'rchi"
    ],
    "Sirdaryo": [
      "Guliston shahri",
      "Shirin shahri",
      "Yangiyer shahri",
      "Oqoltin",
      "Boyovut",
      "Sayxunobod",
      "Guliston tumani",
      "Sardoba",
      "Mirzaobod",
      "Sirdaryo tumani",
      "Xovos"
    ],
    "Toshkent viloyati": [
      "Nurafshon shahri",
      "Olmaliq shahri",
      "Angren shahri",
      "Bekobod shahri",
      "Chirchiq shahri",
      "Ohangaron shahri",
      "Yangiyo'l shahri",
      "Oqqo'rg'on",
      "Ohangaron tumani",
      "Bekobod tumani",
      "Bo'stonliq",
      "Bo'ka",
      "Quyi Chirchiq",
      "Zangiota",
      "Yuqori Chirchiq",
      "Qibray",
      "Parkent",
      "Piskent",
      "O'rta Chirchiq",
      "Chinoz",
      "Yangiyo'l tumani",
      "Toshkent tumani"
    ],
    "Farg'ona": [
      "Farg'ona shahri",
      "Qo'qon shahri",
      "Quvasoy shahri",
      "Marg'ilon shahri",
      "Oltiariq",
      "Qo'shtepa",
      "Bog'dod",
      "Buvayda",
      "Beshariq",
      "Quva",
      "Uchko'prik",
      "Rishton",
      "So'x",
      "Toshloq",
      "O'zbekiston tumani",
      "Farg'ona tumani",
      "Dang'ara",
      "Furqat",
      "Yozyovon"
    ],
    "Xorazm": [
      "Urganch shahri",
      "Xiva shahri",
      "Bog'ot",
      "Gurlan",
      "Qo'shko'pir",
      "Urganch tumani",
      "Xazorasp",
      "Tuproqqal'a",
      "Xonqa",
      "Xiva tumani",
      "Shovot",
      "Yangiariq",
      "Yangibozor"
    ],
    "Toshkent shahri": [
      "Uchtepa",
      "Bektemir",
      "Yunusobod",
      "Mirzo Ulug'bek",
      "Mirobod",
      "Shayxontohur",
      "Olmazor",
      "Sergeli",
      "Sirg'ali",
      "Yakkasaroy",
      "Yashnobod",
      "Yangihayot",
      "Chilonzor"
    ]
  };
  var state = {
    currentUser: null,
    isAuthenticated: false,
    users: [],
    conversations: [],
    messages: {},
    selectedMessageIds: [],
    isDeletingMessages: false,
    blockedUsers: [],
    reportedUsers: [],
    selectedUserId: null,
    pendingChatUserId: null,
    requireProfileCompletion: false,
    activeTab: "people",
    filters: {
      gender: "",
      ageMin: "",
      ageMax: "",
      region: "",
      district: "",
      maritalStatus: "",
      intention: "",
      language: ""
    },
    searchQuery: ""
  };
  async function ensureServerConversation(userId) {
    const currentUserId = String(state.currentUser?.id || "");
    const targetUserId = String(userId || "");
    if (!targetUserId) {
      throw new Error("Suhbatdosh foydalanuvchi ID si topilmadi.");
    }
    if (targetUserId === currentUserId) {
      console.error("O'zingizga xabar yuborishga urinish:", {
        currentUserId,
        targetUserId,
        selectedUser: getSelectedUser()
      });
      throw new Error("O'zingiz bilan suhbat yarata olmaysiz.");
    }
    let conversation = getConversation(targetUserId);
    if (conversation?.serverId) {
      return conversation;
    }
    const result = await apiRequest("/api/conversations", {
      method: "POST",
      body: {
        userId: targetUserId
      }
    });
    const serverConversation = result.conversation || result.data?.conversation || result.data || result;
    const serverId = serverConversation.id || serverConversation._id;
    if (!serverId) {
      throw new Error("Server suhbat ID sini qaytarmadi.");
    }
    if (!conversation) {
      conversation = {
        id: String(serverId),
        serverId: String(serverId),
        participantIds: [currentUserId, targetUserId],
        lastMessage: "",
        unreadCount: 0,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      state.conversations.push(conversation);
    } else {
      conversation.serverId = String(serverId);
    }
    saveState();
    return conversation;
  }
  function normalizeServerMessage(message) {
    const sender = message.sender;
    const receiver = message.receiver;
    const senderId = (sender && typeof sender === "object" ? sender.id || sender._id : sender) || message.senderId || "";
    const receiverId = (receiver && typeof receiver === "object" ? receiver.id || receiver._id : receiver) || message.receiverId || "";
    const rawImageUrl = message.imageUrl || (message.id || message._id ? `/api/messages/${message.id || message._id}/image` : null);
    const imageUrl = rawImageUrl ? rawImageUrl.startsWith("http") ? rawImageUrl : `${APP_CONFIG.apiBaseUrl.replace(/\/$/, "")}${rawImageUrl.startsWith("/") ? "" : "/"}${rawImageUrl}` : null;
    return {
      id: String(message.id || message._id || createId("message")),
      conversationId: String(
        message.conversation?.id || message.conversation?._id || message.conversationId || ""
      ),
      senderId: String(senderId),
      receiverId: String(receiverId),
      type: message.type || "text",
      content: message.type === "image" ? imageUrl : message.text || message.content || "",
      imageUrl,
      callData: message.callData || null,
      createdAt: message.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
      isRead: Boolean(message.isRead),
      status: message.isRead ? "read" : "sent"
    };
  }
  async function loadServerMessages(userId) {
    try {
      const conversation = await ensureServerConversation(userId);
      if (muloqSocket?.connected) {
        muloqSocket.emit("conversation:join", conversation.serverId);
      }
      const result = await apiRequest(
        `/api/conversations/${encodeURIComponent(conversation.serverId)}/messages`
      );
      const messages = Array.isArray(result.messages) ? result.messages : Array.isArray(result.data?.messages) ? result.data.messages : [];
      state.messages[userId] = messages.map(normalizeServerMessage).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      renderMessages();
      renderChats();
      saveState();
      const isActiveChat = String(state.selectedUserId) === String(userId) && !DOM.messagesContainer.hidden && document.visibilityState === "visible";
      if (isActiveChat) {
        try {
          const readResult = await apiRequest(
            `/api/conversations/${encodeURIComponent(conversation.serverId)}/read`,
            {
              method: "PATCH"
            }
          );
          console.log(
            "O'qilgan xabarlar soni:",
            readResult.updatedCount ?? 0
          );
        } catch (readError) {
          console.error(
            "Xabarlarni o'qilgan deb belgilash xatosi:",
            readError
          );
        }
      }
    } catch (error) {
      console.error("Xabarlar tarixini yuklash xatosi:", error);
      showNotification(
        "Xabarlar tarixini yuklab bo'lmadi: " + error.message,
        "error"
      );
    }
  }
  var DOM = {};
  function cacheDOM() {
    const ids = [
      // =========================
      // AUTHENTICATION
      // =========================
      "authModal",
      "closeAuthModal",
      "authModalTitle",
      "authModalDescription",
      "registerForm",
      "loginForm",
      "registerInitialFields",
      "registerTelegramStep",
      "registerAvatar",
      "registerAvatarPreview",
      "registerOtp",
      "telegramBotLink",
      "forgotPasswordForm",
      "forgotUsername",
      "forgotInitialFields",
      "forgotResetFields",
      "forgotCode",
      "forgotNewPassword",
      "forgotConfirmPassword",
      "authSubmitButton",
      "authSwitchText",
      "switchAuthMode",
      "authActions",
      "authUser",
      "authUserName",
      "openLoginButton",
      "openRegisterButton",
      "logoutButton",
      // =========================
      // SIDEBAR
      // =========================
      "myAvatar",
      "myName",
      "globalSearch",
      "clearSearch",
      // Sidebar tabs
      "peopleTab",
      "blockedTab",
      // Sidebar panels
      "peoplePanel",
      "blockedPanel",
      // Blocked users
      "blockedList",
      "blockedCount",
      // People list
      "peopleCount",
      "onlineCount",
      "onlineUsers",
      "peopleList",
      // Chats list
      "totalUnreadCount",
      // Sidebar actions
      "filterButton",
      "myProfileButton",
      "settingsButton",
      "privacyButton",
      // =========================
      // FILTERS
      // =========================
      "filterModal",
      "closeFilterModal",
      "filterForm",
      "filterGender",
      "filterAgeMin",
      "filterAgeMax",
      "filterRegion",
      "filterDistrict",
      "filterMaritalStatus",
      "filterIntention",
      "filterLanguage",
      "resetFilters",
      // =========================
      // CHAT
      // =========================
      "chatMain",
      "chatHeader",
      "chatUserAvatar",
      "chatUserName",
      "chatUserStatus",
      "chatOnlineIndicator",
      "mobileBackButton",
      "searchMessagesButton",
      "messageSearchBar",
      "messageSearchInput",
      "closeMessageSearch",
      "messagesContainer",
      "messagesList",
      "welcomeScreen",
      "messageComposer",
      "messageInput",
      "messageLength",
      "sendMessageButton",
      "typingIndicator",
      "attachImageButton",
      "imageUploadInput",
      "emojiButton",
      "chatMoreButton",
      "openProfilePanelButton",
      "callButton",
      // LIVE VIDEO CALL
      "videoCallModal",
      "videoCallTitle",
      "videoCallStatus",
      "videoCallCloseButton",
      "videoCallRemoteVideo",
      "videoCallLocalVideo",
      "videoCallPlaceholder",
      "videoCallAcceptButton",
      "videoCallMicButton",
      "videoCallCameraButton",
      "videoCallEndButton",
      "videoCallDeclineButton",
      // Face-to-Chat
      "faceVideoButton",
      "faceVideoModal",
      "faceVideoCloseButton",
      "faceVideoLive",
      "faceVideoPreview",
      "faceVideoPlaceholder",
      "faceVideoTimer",
      "faceVideoStatus",
      "faceVideoStartButton",
      "faceVideoStopButton",
      "faceVideoRetakeButton",
      "faceVideoConfirmButton",
      // Face-to-Chat stage
      "faceChatStage",
      "faceChatExpiry",
      "faceChatMyVideo",
      "faceChatMyPlayButton",
      "faceChatMyStatus",
      "faceChatTheirVideo",
      "faceChatTheirPlayButton",
      "faceChatTheirStatus",
      "faceChatInstruction",
      "faceChatConsentButton",
      "faceChatRecordButton",
      "faceChatDeclineButton",
      "faceChatRestartButton",
      // Message selection
      "messageSelectionBar",
      "selectedMessageCount",
      "deleteSelectedMessagesButton",
      "cancelMessageSelectionButton",
      // =========================
      // OWN PROFILE EDITOR
      // =========================
      "editProfileModal",
      "closeEditProfileModal",
      "editProfileForm",
      "editProfileName",
      "editProfileAge",
      "editProfileGender",
      "editProfileRegion",
      "editProfileDistrict",
      "editProfileMaritalStatus",
      "editProfileChildrenCountGroup",
      "editProfileChildrenCount",
      "editProfileBio",
      "editProfileInterests",
      "editProfileLanguages",
      "editProfileIntention",
      "editProfileAvatar",
      "saveProfileButton",
      // =========================
      // USER PROFILE PANEL
      // =========================
      "profilePanel",
      "closeProfilePanel",
      "profileContent",
      "profileEmptyState",
      "profileMainPhoto",
      "profileOnlineStatus",
      "profileName",
      "profileAgeLocation",
      "profileMoreButton",
      "profileBio",
      "profileLocation",
      "profileInterests",
      "profileLanguages",
      "profileIntention",
      "blockUserButton",
      "emojiPicker",
      "emojiCategories",
      "emojiGrid",
      // =========================
      // NOTIFICATIONS
      // =========================
      "notificationContainer"
    ];
    ids.forEach((id) => {
      DOM[id] = document.getElementById(id);
    });
    if (DOM.registerOtp) {
      DOM.registerOtp.required = false;
    }
  }
  function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, (character) => {
      const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };
      return entities[character];
    });
  }
  function createId(prefix = "id") {
    if (window.crypto?.randomUUID) {
      return `${prefix}-${window.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  function getUser(userId) {
    return state.users.find((user) => user.id === userId);
  }
  function getSelectedUser() {
    return getUser(state.selectedUserId);
  }
  function formatTime(date) {
    return new Intl.DateTimeFormat("uz-UZ", {
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(date));
  }
  function formatDate(date) {
    return new Intl.DateTimeFormat("uz-UZ", {
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date(date));
  }
  function showNotification(message, type = "success") {
    if (!DOM.notificationContainer) {
      console.log(message);
      return;
    }
    const notification = document.createElement("div");
    notification.className = `notification ${type}`;
    const icon = document.createElement("i");
    icon.className = type === "error" ? "fa-solid fa-circle-exclamation" : "fa-solid fa-circle-check";
    const text = document.createElement("span");
    text.textContent = message;
    notification.append(icon, text);
    DOM.notificationContainer.appendChild(notification);
    window.setTimeout(() => notification.remove(), 3500);
  }
  function setButtonLoading(button, loading, loadingText = "Kuting...") {
    if (!button) return;
    if (loading) {
      button.dataset.originalText = button.textContent.trim();
      button.disabled = true;
      button.textContent = loadingText;
    } else {
      button.disabled = false;
      if (button.dataset.originalText) {
        button.textContent = button.dataset.originalText;
        delete button.dataset.originalText;
      }
    }
  }
  async function apiRequest(endpoint, options = {}) {
    const config = {
      method: options.method || "GET",
      credentials: "include",
      headers: {
        ...options.headers || {}
      }
    };
    if (options.body instanceof FormData) {
      config.body = options.body;
    } else if (options.body !== void 0) {
      config.headers["Content-Type"] = "application/json";
      config.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(
        `${APP_CONFIG.apiBaseUrl}${endpoint}`,
        config
      );
    } catch (error) {
      console.error("API FETCH ORIGINAL ERROR:", JSON.stringify({
        endpoint,
        url: `${APP_CONFIG.apiBaseUrl}${endpoint}`,
        name: error?.name,
        message: error?.message,
        stack: error?.stack,
        cause: error?.cause ? String(error.cause) : null
      }));
      const networkError = new Error(
        "Server bilan bog'lanib bo'lmadi. Backend ishga tushganini tekshiring."
      );
      networkError.isNetworkError = true;
      throw networkError;
    }
    const contentType = response.headers.get("content-type") || "";
    let result = {};
    if (contentType.includes("application/json")) {
      result = await response.json();
    } else {
      const text = await response.text();
      if (text) {
        result = { message: text };
      }
    }
    if (!response.ok) {
      const error = new Error(
        result.message || result.error || `Server xatosi: ${response.status}`
      );
      error.status = response.status;
      error.data = result;
      throw error;
    }
    return result;
  }
  function normalizeUserResponse(result) {
    const user = result?.user || result?.data?.user || result?.data || result;
    if (!user || typeof user !== "object") {
      throw new Error(
        "Server foydalanuvchi ma'lumotini qaytarmadi."
      );
    }
    const avatarPath = user.avatarUrl || user.avatar || user.profileImage || "";
    let avatar = APP_CONFIG.defaultAvatar;
    if (avatarPath) {
      if (typeof avatarPath === "string" && avatarPath.startsWith("http")) {
        avatar = avatarPath;
      } else if (typeof avatarPath === "string") {
        avatar = `${APP_CONFIG.apiBaseUrl.replace(/\/$/, "")}/${avatarPath.replace(/^\//, "")}`;
      }
    }
    return {
      id: String(user.id || user._id || ""),
      name: user.name || user.fullName || user.username || "Foydalanuvchi",
      username: user.username || "",
      age: user.age !== void 0 && user.age !== null && user.age !== "" ? Number(user.age) : "",
      gender: user.gender || "",
      region: user.region || "",
      district: user.district || user.city || "",
      city: user.district || user.city || "",
      maritalStatus: user.maritalStatus || "",
      childrenCount: user.childrenCount || "",
      avatar,
      hasAvatar: typeof user.hasAvatar === "boolean" ? user.hasAvatar : Boolean(user.avatarUrl || user.avatar || user.profileImage),
      online: Boolean(user.online || user.isOnline),
      bio: user.bio || "",
      interests: Array.isArray(user.interests) ? user.interests : [],
      languages: Array.isArray(user.languages) ? user.languages : ["O'zbek"],
      intention: user.intention || "communication",
      lastSeen: user.lastSeen || null
    };
  }
  async function loadUsersFromServer() {
    if (!state.isAuthenticated || !state.currentUser) {
      state.users = [];
      state.blockedUsers = [];
      renderPeople();
      renderOnlineUsers();
      renderChats();
      renderBlockedUsers();
      return;
    }
    try {
      const result = await apiRequest("/api/users?limit=50");
      const users = Array.isArray(result.users) ? result.users : Array.isArray(result.data?.users) ? result.data.users : Array.isArray(result.data) ? result.data : [];
      const serverUsers = users.map(normalizeUserResponse).filter((user) => String(user.id) !== String(state.currentUser.id));
      const mergedUsers = /* @__PURE__ */ new Map();
      state.users.forEach((user) => {
        if (user?.id) mergedUsers.set(String(user.id), user);
      });
      serverUsers.forEach((user) => {
        const id = String(user.id);
        const existing = mergedUsers.get(id);
        mergedUsers.set(id, existing ? { ...existing, ...user } : user);
      });
      state.users = Array.from(mergedUsers.values()).filter((user) => String(user.id) !== String(state.currentUser.id));
      const blockedResult = await apiRequest("/api/blocked-users");
      const blockedUsers = Array.isArray(blockedResult.users) ? blockedResult.users : Array.isArray(blockedResult.data?.users) ? blockedResult.data.users : [];
      state.blockedUsers = blockedUsers.map((user) => {
        return String(user._id || user.id);
      });
      renderPeople();
      renderOnlineUsers();
      renderChats();
      renderBlockedUsers();
      saveState();
      console.log(
        "MongoDB foydalanuvchilari yuklandi:",
        state.users.length
      );
      console.log(
        "Bloklangan foydalanuvchilar yuklandi:",
        state.blockedUsers.length
      );
    } catch (error) {
      console.error("Ma'lumotlarni yuklash xatosi:", error);
      showNotification(
        "Ma'lumotlarni serverdan yuklab bo'lmadi: " + error.message,
        "error"
      );
    }
  }
  async function loadConversationsFromServer() {
    if (!state.isAuthenticated || !state.currentUser) {
      state.conversations = [];
      renderChats();
      return;
    }
    try {
      const result = await apiRequest("/api/conversations");
      const conversations = Array.isArray(result.conversations) ? result.conversations : Array.isArray(result.data?.conversations) ? result.data.conversations : [];
      state.conversations = conversations.map((item) => {
        const participantIds = (item.participants || []).map((user) => String(user.id || user._id)).filter(Boolean);
        return {
          id: String(item.id || item._id),
          serverId: String(item.id || item._id),
          participantIds,
          lastMessage: item.lastMessageText || "",
          unreadCount: Number(item.unreadCount) || 0,
          createdAt: item.lastMessageAt || (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: item.lastMessageAt || (/* @__PURE__ */ new Date()).toISOString(),
          faceChat: item.faceChat || { required: false, status: "not_required" }
        };
      });
      renderChats();
      saveState();
      console.log("MongoDB suhbatlari yuklandi:", state.conversations.length);
    } catch (error) {
      console.error("Suhbatlarni yuklash xatosi:", error);
    }
  }
  function openAuthModal(mode = "register") {
    if (!DOM.authModal) return;
    DOM.authModal.hidden = false;
    setAuthMode(mode);
    if (mode === "register" && pendingRegistrationNonce) {
      showPendingRegistrationStep();
    }
  }
  function closeAuthModal() {
    if (!DOM.authModal) return;
    DOM.authModal.hidden = true;
  }
  function setAuthMode(mode) {
    const isRegister = mode === "register";
    const registerForm = document.getElementById("registerForm");
    const loginForm = document.getElementById("loginForm");
    const forgotForm = document.getElementById("forgotPasswordForm");
    const switchArea = document.querySelector(".auth-switch");
    registerForm.hidden = !isRegister;
    loginForm.hidden = isRegister;
    forgotForm.hidden = true;
    if (switchArea) switchArea.hidden = false;
    DOM.authModalTitle.textContent = isRegister ? "Ro'yxatdan o'tish" : "Hisobga kirish";
    DOM.authModalDescription.textContent = isRegister ? "ChatMe hisobini yaratish uchun ma'lumotlarni kiriting." : "ChatMe hisobingizga kirish uchun login va parolni kiriting.";
    DOM.authSwitchText.textContent = isRegister ? "Hisobingiz bormi?" : "Hisobingiz yo'qmi?";
    DOM.switchAuthMode.textContent = isRegister ? "Kirish" : "Ro'yxatdan o'tish";
    const forgotButton = document.getElementById("forgotPasswordButton");
    if (forgotButton) forgotButton.hidden = isRegister;
  }
  function updateAuthInterface() {
    const loggedIn = Boolean(state.isAuthenticated && state.currentUser);
    DOM.authActions.hidden = loggedIn;
    DOM.authUser.hidden = !loggedIn;
    if (loggedIn) {
      DOM.authUserName.textContent = state.currentUser.name || state.currentUser.username || "Foydalanuvchi";
      DOM.myName.textContent = state.currentUser.name || "Mening profilim";
      DOM.myAvatar.src = state.currentUser.avatar || APP_CONFIG.defaultAvatar;
      DOM.myAvatar.alt = state.currentUser.name || "Mening profilim";
    } else {
      DOM.authUserName.textContent = "";
      DOM.myName.textContent = "Mening profilim";
      DOM.myAvatar.src = APP_CONFIG.defaultAvatar;
      DOM.myAvatar.alt = "Mening profilim";
    }
  }
  var pendingRegistrationNonce = "";
  var normalizedRegisterAvatarFile = null;
  var PENDING_REGISTRATION_KEY = "chatme_pending_registration_v1";
  function savePendingRegistrationState() {
    try {
      if (!pendingRegistrationNonce || !DOM.telegramBotLink?.href) return;
      localStorage.setItem(PENDING_REGISTRATION_KEY, JSON.stringify({
        nonce: pendingRegistrationNonce,
        telegramUrl: DOM.telegramBotLink.href,
        expiresAt: Date.now() + 30 * 60 * 1e3
      }));
    } catch (error) {
      console.warn("Registration state save error:", error);
    }
  }
  function clearPendingRegistrationState() {
    pendingRegistrationNonce = "";
    try {
      localStorage.removeItem(PENDING_REGISTRATION_KEY);
    } catch (error) {
      console.warn("Registration state clear error:", error);
    }
  }
  function showPendingRegistrationStep() {
    if (!DOM.registerInitialFields || !DOM.registerTelegramStep) return;
    DOM.registerInitialFields.querySelectorAll("[required]").forEach((input) => input.required = false);
    DOM.registerInitialFields.hidden = true;
    DOM.registerTelegramStep.hidden = false;
    if (DOM.registerOtp) DOM.registerOtp.required = true;
  }
  function restorePendingRegistrationState() {
    try {
      const raw = localStorage.getItem(PENDING_REGISTRATION_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved?.nonce || !saved?.telegramUrl || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now() || !saved.telegramUrl.startsWith("https://t.me/")) {
        clearPendingRegistrationState();
        return false;
      }
      pendingRegistrationNonce = saved.nonce;
      DOM.telegramBotLink.href = saved.telegramUrl;
      setAuthMode("register");
      showPendingRegistrationStep();
      DOM.authModal.hidden = false;
      showNotification("Telegramdan kelgan 6 xonali kodni kiriting.");
      return true;
    } catch (error) {
      console.warn("Registration state restore error:", error);
      clearPendingRegistrationState();
      return false;
    }
  }
  async function startTelegramRegistration() {
    const form = DOM.registerForm;
    const formData = new FormData(form);
    if (normalizedRegisterAvatarFile) {
      formData.set(
        "avatar",
        normalizedRegisterAvatarFile,
        normalizedRegisterAvatarFile.name
      );
    }
    const name = String(formData.get("name") || "").trim();
    const username = String(formData.get("username") || "").trim().toLowerCase();
    const password = String(formData.get("password") || "");
    if (!name) {
      showNotification("Ismingizni kiriting.", "error");
      return;
    }
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      showNotification(
        "Login 3\u201330 belgi bo'lsin. Faqat ingliz harflari, raqam va _ ishlating.",
        "error"
      );
      return;
    }
    if (password.length < 8 || password.length > 128) {
      showNotification("Parol 8\u2013128 belgi bo'lishi kerak.", "error");
      return;
    }
    const button = document.getElementById("requestTelegramCode");
    setButtonLoading(button, true, "Tayyorlanmoqda...");
    try {
      formData.set("name", name);
      formData.set("username", username);
      formData.set("password", password);
      const result = await apiRequest(
        APP_CONFIG.endpoints.registerStart,
        {
          method: "POST",
          body: formData
        }
      );
      if (!result.telegramUrl || !result.nonce) {
        throw new Error("Telegram havolasi yaratilmadi. Qayta urinib ko'ring.");
      }
      pendingRegistrationNonce = result.nonce;
      document.getElementById("telegramBotLink").href = result.telegramUrl;
      savePendingRegistrationState();
      showPendingRegistrationStep();
      const otpInput = document.getElementById("registerOtp");
      otpInput.focus();
      showNotification(
        "Endi Telegram botni ochib Start tugmasini bosing."
      );
    } catch (error) {
      console.error("Registration start error:", error);
      showNotification(
        error.message || "Telegram tasdiqlashini boshlashda xatolik.",
        "error"
      );
    } finally {
      setButtonLoading(button, false);
    }
  }
  async function handleRegister(event) {
    event.preventDefault();
    const code = String(
      document.getElementById("registerOtp").value || ""
    ).trim();
    if (!pendingRegistrationNonce) {
      showNotification("Avval Telegram orqali kod oling.", "error");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      showNotification("6 xonali tasdiqlash kodini kiriting.", "error");
      return;
    }
    const submitButton = document.getElementById("authSubmitButton");
    setButtonLoading(submitButton, true, "Tekshirilmoqda...");
    try {
      const result = await apiRequest(
        APP_CONFIG.endpoints.registerComplete,
        {
          method: "POST",
          body: {
            nonce: pendingRegistrationNonce,
            code
          }
        }
      );
      clearPendingRegistrationState();
      if (result.user) {
        state.currentUser = normalizeUserResponse(result.user);
        state.isAuthenticated = true;
      } else {
        await restoreSession();
      }
      if (!state.isAuthenticated) {
        throw new Error("Hisob yaratildi, ammo sessiyani tiklab bo'lmadi. Qayta kiring.");
      }
      updateAuthInterface();
      closeAuthModal();
      DOM.registerForm.reset();
      document.getElementById("registerInitialFields").hidden = false;
      document.getElementById("registerInitialFields").querySelectorAll("input").forEach((input) => {
        if (input.type !== "file") input.required = true;
      });
      document.getElementById("registerTelegramStep").hidden = true;
      document.getElementById("registerOtp").required = false;
      document.getElementById("registerAvatarPreview").src = "https://placehold.co/120x120/e9e5ff/7357f5?text=+";
      showNotification("ChatMe hisobingiz muvaffaqiyatli yaratildi!");
      initializeSocketConnection();
      initializePushNotifications();
      await loadUsersFromServer();
    } catch (error) {
      console.error("Registration complete error:", error);
      showNotification(
        error.message || "Tasdiqlashda xatolik yuz berdi.",
        "error"
      );
    } finally {
      setButtonLoading(submitButton, false);
    }
  }
  var passwordResetToken = "";
  async function requestPasswordResetCode() {
    const usernameInput = document.getElementById("forgotUsername");
    const username = String(usernameInput.value || "").trim().toLowerCase();
    if (!username) {
      showNotification("Loginingizni kiriting.", "error");
      usernameInput.focus();
      return;
    }
    const button = document.getElementById("forgotRequestCode");
    setButtonLoading(button, true, "Yuborilmoqda...");
    try {
      const result = await apiRequest(
        APP_CONFIG.endpoints.passwordForgot,
        {
          method: "POST",
          body: { username }
        }
      );
      if (!result.resetToken) {
        throw new Error("Tiklash tokeni olinmadi.");
      }
      passwordResetToken = result.resetToken;
      document.getElementById("forgotResetFields").hidden = false;
      document.getElementById("forgotCode").required = true;
      document.getElementById("forgotNewPassword").required = true;
      document.getElementById("forgotConfirmPassword").required = true;
      document.getElementById("forgotCode").focus();
      showNotification(
        result.message || "Telegramga tasdiqlash kodi yuborildi."
      );
    } catch (error) {
      console.error("Password reset request error:", error);
      showNotification(
        error.message || "Kod yuborilmadi. Login va Telegram bog'langanini tekshiring.",
        "error"
      );
    } finally {
      setButtonLoading(button, false);
    }
  }
  async function handlePasswordReset(event) {
    event.preventDefault();
    if (!passwordResetToken) {
      showNotification("Avval Telegramdan tiklash kodini oling.", "error");
      return;
    }
    const code = document.getElementById("forgotCode").value.trim();
    const password = document.getElementById("forgotNewPassword").value;
    const confirmPassword = document.getElementById("forgotConfirmPassword").value;
    if (!/^\d{6}$/.test(code)) {
      showNotification("6 xonali kodni kiriting.", "error");
      return;
    }
    if (password.length < 8 || password.length > 128) {
      showNotification("Yangi parol 8\u2013128 belgi bo'lishi kerak.", "error");
      return;
    }
    if (password !== confirmPassword) {
      showNotification("Parollar bir xil emas.", "error");
      return;
    }
    const button = document.getElementById("forgotResetButton");
    setButtonLoading(button, true, "Yangilanmoqda...");
    try {
      const result = await apiRequest(
        APP_CONFIG.endpoints.passwordReset,
        {
          method: "POST",
          body: {
            resetToken: passwordResetToken,
            code,
            password
          }
        }
      );
      passwordResetToken = "";
      const loginForm = DOM.loginForm;
      loginForm.querySelector('[name="username"]').value = document.getElementById("forgotUsername").value.trim();
      document.getElementById("forgotPasswordForm").reset();
      document.getElementById("forgotResetFields").hidden = true;
      document.getElementById("forgotCode").required = false;
      document.getElementById("forgotNewPassword").required = false;
      document.getElementById("forgotConfirmPassword").required = false;
      setAuthMode("login");
      showNotification(
        result.message || "Parolingiz yangilandi. Endi yangi parol bilan kiring."
      );
    } catch (error) {
      console.error("Password reset error:", error);
      showNotification(
        error.message || "Parolni yangilashda xatolik.",
        "error"
      );
    } finally {
      setButtonLoading(button, false);
    }
  }
  async function handleLogin(event) {
    event.preventDefault();
    const formData = new FormData(DOM.loginForm);
    const username = String(formData.get("username") || "").trim();
    const password = String(formData.get("password") || "");
    if (!username || !password) {
      showNotification("Login va parolni kiriting.", "error");
      return;
    }
    const submitButton = DOM.loginForm.querySelector(
      'button[type="submit"]'
    );
    setButtonLoading(submitButton, true, "Kirilmoqda...");
    try {
      await apiRequest(APP_CONFIG.endpoints.login, {
        method: "POST",
        body: { username, password }
      });
      await restoreSession();
      if (!state.isAuthenticated) {
        throw new Error("Sessiyani tiklab bo'lmadi. Qayta urinib ko'ring.");
      }
      updateAuthInterface();
      closeAuthModal();
      DOM.loginForm.reset();
      showNotification("Hisobingizga muvaffaqiyatli kirdingiz!");
      initializeSocketConnection();
      initializePushNotifications();
      await loadUsersFromServer();
    } catch (error) {
      console.error("Login error:", error);
      showNotification(
        error.message || "Login yoki parol noto'g'ri.",
        "error"
      );
    } finally {
      setButtonLoading(submitButton, false);
    }
  }
  async function restoreSession() {
    try {
      const result = await apiRequest(APP_CONFIG.endpoints.me);
      state.currentUser = normalizeUserResponse(result);
      state.isAuthenticated = true;
      updateAuthInterface();
      return state.currentUser;
    } catch (error) {
      if (error.status !== 401 && error.status !== 403) {
        console.warn("Session tekshiruvi:", error.message);
      }
      state.currentUser = null;
      state.isAuthenticated = false;
      updateAuthInterface();
      return null;
    }
  }
  async function handleLogout() {
    try {
      await apiRequest(APP_CONFIG.endpoints.logout, {
        method: "POST"
      });
    } catch (error) {
      console.warn("Logout server xabari:", error.message);
    }
    if (muloqSocket) {
      muloqSocket.disconnect();
      muloqSocket = null;
    }
    state.currentUser = null;
    state.isAuthenticated = false;
    state.selectedUserId = null;
    state.users = [];
    closeAuthModal();
    closeMobileChat();
    closeMobileProfile();
    DOM.chatHeader.hidden = true;
    DOM.messagesContainer.hidden = true;
    DOM.messageComposer.hidden = true;
    DOM.welcomeScreen.hidden = false;
    DOM.profileContent.hidden = true;
    DOM.profileEmptyState.hidden = false;
    updateAuthInterface();
    showNotification("Hisobingizdan chiqdingiz.");
  }
  function saveState() {
    const data = {
      conversations: state.conversations,
      messages: state.messages,
      blockedUsers: state.blockedUsers,
      reportedUsers: state.reportedUsers
    };
    try {
      localStorage.setItem(
        APP_CONFIG.storageKey,
        JSON.stringify(data)
      );
    } catch (error) {
      console.error("LocalStorage saqlash xatosi:", error);
      showNotification(
        "Saqlash joyi to'lib qolgan. Katta rasmlarni o'chirib ko'ring.",
        "error"
      );
    }
  }
  function loadState() {
    try {
      const saved = localStorage.getItem(APP_CONFIG.storageKey);
      if (!saved) return;
      const data = JSON.parse(saved);
      state.conversations = Array.isArray(data.conversations) ? data.conversations : [];
      state.messages = data.messages && typeof data.messages === "object" ? data.messages : {};
      state.blockedUsers = Array.isArray(data.blockedUsers) ? data.blockedUsers : [];
      state.reportedUsers = Array.isArray(data.reportedUsers) ? data.reportedUsers : [];
    } catch (error) {
      console.error("Saqlangan ma'lumotlarni o'qish xatosi:", error);
    }
  }
  function getConversation(userId) {
    const targetUserId = String(userId || "");
    const currentUserId = String(state.currentUser?.id || "");
    return state.conversations.find((conversation) => {
      const participantIds = (conversation.participantIds || []).map((id) => String(id));
      return participantIds.includes(targetUserId) && participantIds.includes(currentUserId);
    });
  }
  function getConversationMessages(userId) {
    return state.messages[userId] || [];
  }
  function getLastMessage(userId) {
    const messages = getConversationMessages(userId);
    return messages.length ? messages[messages.length - 1] : null;
  }
  function createConversation(userId) {
    let conversation = getConversation(userId);
    if (conversation) return conversation;
    const currentId = state.currentUser?.id || "guest-user";
    conversation = {
      id: createId("conversation"),
      participantIds: [currentId, userId],
      lastMessage: null,
      unreadCount: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.conversations.push(conversation);
    saveState();
    return conversation;
  }
  function updateConversation(userId) {
    const conversation = getConversation(userId);
    if (!conversation) return;
    const lastMessage = getLastMessage(userId);
    conversation.lastMessage = lastMessage ? lastMessage.content : "";
    conversation.updatedAt = lastMessage ? lastMessage.createdAt : (/* @__PURE__ */ new Date()).toISOString();
    saveState();
  }
  function matchesIntention(userIntention, selectedIntention) {
    if (!selectedIntention) return true;
    const value = String(userIntention || "").toLocaleLowerCase("uz");
    const intentionMap = {
      friendship: ["do'st", "dost", "friend"],
      communication: ["suhbat", "muloqot", "communication"],
      serious: ["jiddiy", "serious"]
    };
    const keywords = intentionMap[selectedIntention] || [selectedIntention];
    return keywords.some((keyword) => value.includes(keyword));
  }
  function matchesLanguage(userLanguages, selectedLanguage) {
    if (!selectedLanguage) return true;
    const languageMap = {
      uz: ["o'zbek", "uzbek", "uz"],
      ru: ["rus", "russian", "ru"],
      en: ["ingliz", "english", "en"]
    };
    const accepted = languageMap[selectedLanguage] || [selectedLanguage];
    return (userLanguages || []).some((language) => {
      const normalized = String(language).toLocaleLowerCase("uz");
      return accepted.some((item) => normalized.includes(item));
    });
  }
  function getFilteredUsers() {
    const query = state.searchQuery.trim().toLocaleLowerCase("uz");
    return state.users.filter((user) => {
      if (state.currentUser && user.id === state.currentUser.id) {
        return false;
      }
      if (state.blockedUsers.includes(user.id)) {
        return false;
      }
      const filters = state.filters;
      if (filters.gender && user.gender !== filters.gender) {
        return false;
      }
      if (filters.ageMin && Number(user.age) < Number(filters.ageMin)) {
        return false;
      }
      if (filters.ageMax && Number(user.age) > Number(filters.ageMax)) {
        return false;
      }
      if (filters.region && user.region !== filters.region) {
        return false;
      }
      if (filters.district && user.district !== filters.district) {
        return false;
      }
      if (filters.maritalStatus && user.maritalStatus !== filters.maritalStatus) {
        return false;
      }
      if (!matchesIntention(user.intention, filters.intention)) {
        return false;
      }
      if (!matchesLanguage(user.languages, filters.language)) {
        return false;
      }
      if (query) {
        const searchable = [
          user.name,
          user.region,
          user.district,
          user.bio,
          user.intention,
          ...user.interests || [],
          ...user.languages || []
        ].join(" ").toLocaleLowerCase("uz");
        if (!searchable.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }
  function renderUnifiedList() {
    const currentId = String(state.currentUser?.id || "guest-user");
    const users = getFilteredUsers().filter((user) => {
      const userId = String(user.id || user._id || "");
      return userId && userId !== currentId && !state.blockedUsers.map(String).includes(userId);
    });
    const items = users.map((user) => {
      const userId = String(user.id || user._id);
      const conversation = state.conversations.find((item) => {
        const participantIds = (item.participantIds || []).map(String);
        return participantIds.includes(currentId) && participantIds.includes(userId);
      }) || null;
      const lastMessage = getLastMessage(userId);
      let preview = `${user.region || ""}`;
      if (user.district) {
        preview += preview ? ` \xB7 ${user.district}` : user.district;
      }
      if (lastMessage) {
        preview = lastMessage.type === "image" ? "Rasm yuborildi" : lastMessage.content || lastMessage.text || "Xabar yuborildi";
      } else if (conversation?.lastMessageText) {
        preview = conversation.lastMessageText;
      } else if (typeof conversation?.lastMessage === "string" && conversation.lastMessage) {
        preview = conversation.lastMessage;
      }
      const unreadCount = Number(conversation?.unreadCount) || 0;
      const messageDate = lastMessage?.createdAt || conversation?.lastMessageAt || conversation?.updatedAt;
      const time = lastMessage || conversation?.lastMessageAt ? messageDate ? formatTime(messageDate) : "" : "";
      return {
        user,
        userId,
        conversation,
        preview: preview || "Hudud ko'rsatilmagan",
        unreadCount,
        time,
        sortDate: conversation ? new Date(conversation.updatedAt || conversation.lastMessageAt || 0).getTime() : 0
      };
    });
    items.sort((a, b) => {
      if (a.conversation && !b.conversation) return -1;
      if (!a.conversation && b.conversation) return 1;
      if (a.conversation && b.conversation) {
        return b.sortDate - a.sortDate;
      }
      return String(a.user.name || "").localeCompare(
        String(b.user.name || ""),
        "uz"
      );
    });
    const totalUnread = items.reduce((total, item) => {
      return total + item.unreadCount;
    }, 0);
    if (DOM.totalUnreadCount) {
      DOM.totalUnreadCount.textContent = totalUnread;
      DOM.totalUnreadCount.hidden = totalUnread === 0;
    }
    if (DOM.peopleCount) {
      DOM.peopleCount.textContent = items.length;
    }
    if (!items.length) {
      const emptyHTML = `
        <div class="list-placeholder">
            <i class="fa-solid fa-magnifying-glass"></i>
            <h3>Foydalanuvchi topilmadi</h3>
            <p>Qidiruv yoki filtr shartlarini o'zgartirib ko'ring.</p>
        </div>
    `;
      if (DOM.peopleList) {
        DOM.peopleList.innerHTML = emptyHTML;
      }
      return;
    }
    const html = items.map((item) => {
      const { user, userId, preview, unreadCount, time } = item;
      return `
            <article
                class="chat-list-item ${state.selectedUserId === userId ? "active" : ""}"
                data-user-id="${escapeHTML(userId)}"
                tabindex="0"
                role="button"
                aria-label="${escapeHTML(user.name)} bilan suhbatni ochish"
            >
                <div class="user-avatar">
                    <img
                        src="${escapeHTML(user.avatar || APP_CONFIG.defaultAvatar)}"
                        alt="${escapeHTML(user.name)}"
                        loading="lazy"
                    >

                    ${user.online ? '<span class="online-indicator"></span>' : ""}
                </div>

                <div class="chat-list-info">
                    <h3>
                        ${escapeHTML(user.name)}
                        ${user.age ? `, ${Number(user.age)}` : ""}
                    </h3>

                    <p>${escapeHTML(preview)}</p>
                </div>

                <div class="chat-list-meta">
                    <span>${escapeHTML(time)}</span>

                    ${unreadCount > 0 ? `
                            <span class="chat-unread-badge">
                                ${unreadCount}
                            </span>
                        ` : ""}
                </div>
            </article>
        `;
    }).join("");
    if (DOM.peopleList) {
      DOM.peopleList.innerHTML = html;
    }
    if (DOM.chatList) {
      DOM.chatList.innerHTML = html;
    }
  }
  function renderPeople() {
    renderUnifiedList();
  }
  function renderChats() {
    renderUnifiedList();
  }
  function renderOnlineUsers() {
    const currentId = String(state.currentUser?.id || "");
    const blockedIds = (state.blockedUsers || []).map(
      (id) => String(id)
    );
    const onlineUsers = (state.users || []).filter((user) => {
      const userId = String(user.id || user._id || "");
      return userId && userId !== currentId && !blockedIds.includes(userId) && user.online === true;
    });
    if (DOM.onlineCount) {
      DOM.onlineCount.textContent = onlineUsers.length;
    }
  }
  function renderBlockedUsers() {
    const blockedIds = state.blockedUsers;
    DOM.blockedCount.textContent = blockedIds.length;
    DOM.blockedCount.hidden = blockedIds.length === 0;
    if (!blockedIds.length) {
      DOM.blockedList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-solid fa-user-lock"></i>
                <h3>Bloklanganlar yo'q</h3>
                <p>
                    Siz bloklagan foydalanuvchilar shu yerda ko'rinadi.
                </p>
            </div>
        `;
      return;
    }
    DOM.blockedList.innerHTML = blockedIds.map((userId) => {
      const user = getUser(userId);
      if (!user) {
        return `
                <article class="blocked-user-card">
                    <div class="blocked-user-info">
                        <h3>Foydalanuvchi</h3>
                        <span>Bloklangan</span>
                    </div>

                    <button
                        class="unblock-user-button"
                        data-unblock-user-id="${escapeHTML(userId)}"
                    >
                        Blokdan chiqarish
                    </button>
                </article>
            `;
      }
      return `
            <article class="blocked-user-card">
                <img
                    src="${escapeHTML(user.avatar || APP_CONFIG.defaultAvatar)}"
                    alt="${escapeHTML(user.name)}"
                >

                <div class="blocked-user-info">
                    <h3>${escapeHTML(user.name)}</h3>
                    <span>Bloklangan</span>
                </div>

                <button
                    class="unblock-user-button"
                    data-unblock-user-id="${escapeHTML(user.id)}"
                >
                    Blokdan chiqarish
                </button>
            </article>
        `;
    }).join("");
  }
  async function unblockUser(userId) {
    try {
      const result = await apiRequest(
        `/api/users/${encodeURIComponent(userId)}/block`,
        {
          method: "DELETE"
        }
      );
      if (result.success === false) {
        throw new Error(result.message || "Blokdan chiqarish amalga oshmadi.");
      }
      state.blockedUsers = state.blockedUsers.filter(
        (id) => String(id) !== String(userId)
      );
      saveState();
      renderBlockedUsers();
      renderPeople();
      renderChats();
      showNotification("Foydalanuvchi blokdan chiqarildi.");
    } catch (error) {
      console.error("Blokdan chiqarish xatosi:", error);
      showNotification(error.message || "Blokdan chiqarishda xatolik yuz berdi.", "error");
    }
  }
  function clearFaceChatVideoElements() {
    for (const element of [
      DOM.faceChatMyVideo,
      DOM.faceChatTheirVideo
    ]) {
      if (!element) continue;
      element.pause();
      element.onended = null;
      element.ontimeupdate = null;
      element.onloadeddata = null;
      element.onplay = null;
      element.onpause = null;
      element.removeAttribute("src");
      element.load();
      element.hidden = true;
      element.dataset.faceChatOwner = "";
      const playButton = document.getElementById(
        element.id === "faceChatMyVideo" ? "faceChatMyPlayButton" : "faceChatTheirPlayButton"
      );
      if (playButton) playButton.hidden = true;
    }
  }
  async function refreshFaceChatPanel(userId) {
    if (!state.isAuthenticated || !state.currentUser) {
      DOM.faceChatStage.hidden = true;
      DOM.messagesContainer.hidden = false;
      DOM.messageComposer.hidden = false;
      return;
    }
    try {
      const conversation = await ensureServerConversation(userId);
      if (String(state.selectedUserId) === String(userId)) {
        await apiRequest(
          `/api/conversations/${encodeURIComponent(conversation.serverId)}/read`,
          { method: "PATCH" }
        );
        if (String(state.selectedUserId) === String(userId)) {
          const localConversation = getConversation(userId);
          if (localConversation) localConversation.unreadCount = 0;
          renderChats();
        }
      }
      const result = await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/status`
      );
      if (String(state.selectedUserId) !== String(userId)) return;
      const faceChat = result.faceChat;
      if (!faceChat) {
        throw new Error("Face-to-Chat holati serverdan olinmadi.");
      }
      conversation.faceChat = {
        required: true,
        status: faceChat.status
      };
      if (faceChat.status === "unlocked") {
        clearFaceChatVideoElements();
        DOM.faceChatStage.hidden = true;
        DOM.messagesContainer.hidden = false;
        DOM.messageComposer.hidden = false;
        await loadServerMessages(userId);
        return;
      }
      DOM.messagesContainer.hidden = true;
      DOM.messageComposer.hidden = true;
      DOM.faceChatStage.hidden = false;
      const currentId = String(state.currentUser.id);
      const otherId = String(userId);
      const expiry = faceChat.expiresAt ? new Date(faceChat.expiresAt) : null;
      DOM.faceChatExpiry.textContent = expiry && !Number.isNaN(expiry.getTime()) ? "Taklif muddati: " + expiry.toLocaleString("uz-UZ") : "";
      const isPending = faceChat.status === "pending";
      const canRestart = ["expired", "declined"].includes(faceChat.status);
      DOM.faceChatRestartButton.hidden = !canRestart;
      DOM.faceChatRestartButton.disabled = !canRestart;
      DOM.faceChatRecordButton.disabled = !isPending || faceChat.mine.videoUploaded;
      DOM.faceChatDeclineButton.hidden = !(isPending && faceChat.mine.videoUploaded);
      DOM.faceChatDeclineButton.disabled = !(isPending && faceChat.mine.videoUploaded);
      const canApprove = Boolean(faceChat.isInitiator);
      DOM.faceChatConsentButton.hidden = !canApprove;
      DOM.faceChatConsentButton.disabled = !(isPending && canApprove && faceChat.mine.videoUploaded && faceChat.theirs.videoUploaded && faceChat.mine.viewedTheirVideo);
      if (faceChat.status === "expired") {
        DOM.faceChatInstruction.textContent = "Tanishuv taklifining 24 soatlik muddati tugadi.";
      } else if (faceChat.status === "declined") {
        DOM.faceChatInstruction.textContent = "Bu tanishuv taklifi rad etilgan.";
      } else if (faceChat.status !== "pending") {
        DOM.faceChatInstruction.textContent = "Tanishuv hozircha davom ettirilmaydi.";
      } else if (!faceChat.mine.videoUploaded) {
        DOM.faceChatInstruction.textContent = "Tanishuvni boshlash uchun avval o'z video salomingizni yuboring.";
      } else if (!faceChat.theirs.videoUploaded) {
        DOM.faceChatInstruction.textContent = "Videongiz yuborildi. Endi suhbatdoshingiz videosini kuting.";
      } else if (!faceChat.isInitiator) {
        DOM.faceChatInstruction.textContent = "Videongiz yuborildi. Tanishuvni boshlash qarorini birinchi video yuborgan foydalanuvchi beradi.";
      } else if (!faceChat.mine.viewedTheirVideo) {
        DOM.faceChatInstruction.textContent = "Suhbatdoshingiz videosini tomosha qiling. Keyin tanishuvni boshlashga qaror qilishingiz mumkin.";
      } else {
        DOM.faceChatInstruction.textContent = "Ikkala video ham tayyor. Tanishuvni boshlash uchun tugmani bosing.";
      }
      DOM.faceChatMyStatus.textContent = faceChat.mine.videoUploaded ? "Videongiz yuborilgan" : "Video yuborilmagan";
      DOM.faceChatTheirStatus.textContent = faceChat.theirs.videoUploaded ? faceChat.theirs.viewedTheirVideo ? "Suhbatdoshingiz sizning videongizni ko'rgan" : "Video yuborilgan" : "Video kutilmoqda";
      async function loadPrivateVideo(element, ownerId, uploaded, statusElement, emptyText, isOther) {
        if (!isPending) {
          element.pause();
          element.removeAttribute("src");
          element.load();
          element.hidden = true;
          element.dataset.faceChatOwner = "";
          statusElement.textContent = faceChat.status === "expired" ? "Taklif muddati tugagan" : faceChat.status === "declined" ? "Taklif rad etilgan" : emptyText;
          return;
        }
        if (!uploaded) {
          element.pause();
          element.removeAttribute("src");
          element.load();
          element.hidden = true;
          element.dataset.faceChatOwner = "";
          statusElement.textContent = emptyText;
          return;
        }
        if (element.dataset.faceChatOwner === ownerId && element.src && !element.paused) {
          return;
        }
        try {
          const videoResult = await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/${encodeURIComponent(ownerId)}`
          );
          if (String(state.selectedUserId) !== String(userId)) return;
          if (!videoResult.videoUrl) {
            throw new Error("Video havolasi topilmadi.");
          }
          element.autoplay = false;
          element.loop = false;
          element.muted = false;
          element.volume = 1;
          element.controls = false;
          element.playsInline = true;
          element.preload = "auto";
          element.crossOrigin = "anonymous";
          element.src = videoResult.videoUrl;
          element.dataset.faceChatOwner = ownerId;
          element.hidden = false;
          const playButton = document.getElementById(
            element.id === "faceChatMyVideo" ? "faceChatMyPlayButton" : "faceChatTheirPlayButton"
          );
          if (playButton) playButton.hidden = false;
          statusElement.textContent = "Ko'rish uchun Play tugmasini bosing";
          element.onloadeddata = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = element.videoWidth;
              canvas.height = element.videoHeight;
              const context = canvas.getContext("2d");
              if (!context || !canvas.width || !canvas.height) return;
              context.drawImage(element, 0, 0, canvas.width, canvas.height);
              element.poster = canvas.toDataURL("image/jpeg", 0.82);
            } catch (error) {
              console.warn("Video posterini tayyorlab bo'lmadi:", error);
            }
          };
          element.onplay = async () => {
            if (playButton) playButton.hidden = true;
            if (!isOther || element.dataset.faceChatViewed === "true") {
              return;
            }
            element.dataset.faceChatViewed = "true";
            try {
              await apiRequest(
                `/api/face-chat/${encodeURIComponent(conversation.serverId)}/viewed`,
                { method: "POST", body: {} }
              );
              await refreshFaceChatPanel(userId);
            } catch (error) {
              element.dataset.faceChatViewed = "false";
              console.error("Video ko'rilganini qayd etish xatosi:", error);
            }
          };
          element.onpause = () => {
            if (playButton && !element.ended) {
              playButton.hidden = false;
            }
          };
          element.onended = () => {
            element.currentTime = 0;
            if (playButton) playButton.hidden = false;
          };
        } catch (error) {
          console.error("Face-to-Chat video olish xatosi:", error);
          statusElement.textContent = "Videoni yuklab bo'lmadi. Qayta urinib ko'ring.";
        }
      }
      await Promise.all([
        loadPrivateVideo(
          DOM.faceChatMyVideo,
          currentId,
          faceChat.mine.videoUploaded,
          DOM.faceChatMyStatus,
          "Video yuborilmagan",
          false
        ),
        loadPrivateVideo(
          DOM.faceChatTheirVideo,
          otherId,
          faceChat.theirs.videoUploaded,
          DOM.faceChatTheirStatus,
          "Suhbatdoshingiz videosi kutilmoqda",
          true
        )
      ]);
    } catch (error) {
      if (error.status === 404) {
        DOM.faceChatStage.hidden = true;
        DOM.messagesContainer.hidden = false;
        DOM.messageComposer.hidden = false;
        await loadServerMessages(userId);
        return;
      }
      console.error("Face-to-Chat holatini olish xatosi:", error);
      if (String(state.selectedUserId) === String(userId)) {
        DOM.faceChatStage.hidden = false;
        DOM.messagesContainer.hidden = true;
        DOM.messageComposer.hidden = true;
        DOM.faceChatInstruction.textContent = "Tanishuv holatini serverdan olib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.";
      }
    }
  }
  function isProfileComplete(user) {
    const age = Number(user?.age);
    return Boolean(
      user && Number.isInteger(age) && age >= 18 && age <= 100 && ["male", "female", "other"].includes(user.gender) && String(user.region || "").trim() && String(user.district || "").trim() && ["single", "divorced"].includes(user.maritalStatus) && (user.maritalStatus !== "divorced" || ["none", "1", "2", "3", "4", "5+"].includes(user.childrenCount)) && Boolean(user.hasAvatar)
    );
  }
  function openChat(userId) {
    const user = getUser(userId);
    if (!user) return;
    if (state.blockedUsers.includes(userId)) {
      showNotification("Bu foydalanuvchi bloklangan.", "error");
      return;
    }
    if (state.isAuthenticated && !isProfileComplete(state.currentUser)) {
      state.pendingChatUserId = userId;
      state.requireProfileCompletion = true;
      openMyProfileEditor();
      showNotification("Chatni boshlashdan oldin profilingizni to'ldiring.", "error");
      return;
    }
    state.selectedMessageIds = [];
    state.selectedUserId = userId;
    createConversation(userId);
    const conversation = getConversation(userId);
    if (conversation) {
      conversation.unreadCount = 0;
    }
    DOM.welcomeScreen.hidden = true;
    DOM.chatHeader.hidden = false;
    DOM.faceChatStage.hidden = true;
    DOM.messagesContainer.hidden = state.isAuthenticated;
    DOM.messageComposer.hidden = state.isAuthenticated;
    DOM.chatUserName.textContent = `${user.name}, ${user.age}`;
    DOM.chatUserAvatar.src = user.avatar || APP_CONFIG.defaultAvatar;
    DOM.chatUserAvatar.alt = user.name;
    DOM.chatUserStatus.textContent = user.online ? "Online" : "Offline";
    DOM.chatOnlineIndicator.hidden = !user.online;
    DOM.profileEmptyState.hidden = true;
    DOM.profileContent.hidden = false;
    renderMessages();
    if (state.isAuthenticated) {
      refreshFaceChatPanel(userId);
    } else {
      DOM.faceChatStage.hidden = true;
      DOM.messagesContainer.hidden = false;
      DOM.messageComposer.hidden = false;
    }
    renderProfile(user);
    renderPeople();
    renderChats();
    if (window.innerWidth <= 650) {
      document.querySelector(".app-container")?.classList.add("mobile-chat-open");
    }
    saveState();
  }
  function renderProfile(user) {
    if (!user) return;
    DOM.profileMainPhoto.src = user.avatar || APP_CONFIG.defaultAvatar;
    DOM.profileMainPhoto.alt = user.name;
    DOM.profileName.textContent = user.name;
    DOM.profileAgeLocation.textContent = `${user.age || "?"} yosh \xB7 ${user.region || "Hudud ko'rsatilmagan"}`;
    DOM.profileLocation.textContent = `${user.region || ""}${user.district ? " \xB7 " + user.district : ""}`;
    DOM.profileBio.textContent = user.bio || "Foydalanuvchi hali o'zi haqida ma'lumot kiritmagan.";
    DOM.profileLanguages.textContent = (user.languages || []).join(", ") || "Ko'rsatilmagan";
    DOM.profileIntention.textContent = user.intention || "Ko'rsatilmagan";
    DOM.profileOnlineStatus.hidden = !user.online;
    DOM.profileInterests.innerHTML = (user.interests || []).map((interest) => `
        <span class="interest-tag">${escapeHTML(interest)}</span>
    `).join("");
  }
  function openProfile(userId) {
    const user = getUser(userId);
    if (!user) return;
    if (window.innerWidth <= 650) {
      DOM.profilePanel.classList.add("mobile-profile-open");
    }
    renderProfile(user);
    DOM.profileEmptyState.hidden = true;
    DOM.profileContent.hidden = false;
  }
  async function sendMessage(content, type = "text") {
    var _a;
    const user = getSelectedUser();
    if (!state.isAuthenticated || !state.currentUser) {
      showNotification("Xabar yuborish uchun hisobingizga kiring.", "error");
      return;
    }
    if (!user) {
      showNotification("Avval suhbatdoshni tanlang.", "error");
      return;
    }
    if (state.blockedUsers.includes(user.id)) {
      showNotification("Bu foydalanuvchiga xabar yuborib bo'lmaydi.", "error");
      return;
    }
    const isImage = type === "image";
    const imageFile = isImage ? selectedImageFile : null;
    const normalizedContent = String(content || "").trim();
    if (isImage && !imageFile) return;
    if (!isImage && !normalizedContent) return;
    if (!isImage && normalizedContent.length > APP_CONFIG.maxMessageLength) {
      showNotification("Xabar juda uzun.", "error");
      return;
    }
    const userId = String(user.id);
    const currentUserId = String(state.currentUser.id);
    const tempId = `temp-${currentUserId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tempMessage = {
      id: tempId,
      _id: tempId,
      conversationId: null,
      senderId: currentUserId,
      receiverId: userId,
      content: isImage ? selectedImagePreviewUrl : normalizedContent,
      imageUrl: isImage ? selectedImagePreviewUrl : null,
      type: isImage ? "image" : "text",
      isRead: false,
      status: "sending",
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    (_a = state.messages)[userId] || (_a[userId] = []);
    state.messages[userId].push(tempMessage);
    if (!isImage) {
      DOM.messageInput.value = "";
    } else {
      clearSelectedImage();
    }
    updateComposerState();
    updateConversation(userId);
    renderMessages();
    renderChats();
    saveState();
    try {
      const conversation = await ensureServerConversation(userId);
      if (!conversation?.serverId) {
        throw new Error("Suhbat serverda yaratilmadi.");
      }
      tempMessage.conversationId = String(conversation.serverId);
      const formData = new FormData();
      formData.append("conversationId", conversation.serverId);
      if (isImage) {
        formData.append("image", imageFile);
      } else {
        formData.append("text", normalizedContent);
      }
      const result = await apiRequest("/api/messages", {
        method: "POST",
        body: formData
      });
      const savedMessage = result.message || result.data?.message;
      if (!savedMessage) {
        throw new Error("Server xabar ma'lumotlarini qaytarmadi.");
      }
      const message = normalizeServerMessage(savedMessage);
      const messages = state.messages[userId] || [];
      const tempIndex = messages.findIndex(
        (item) => String(item.id || item._id) === tempId
      );
      const duplicateIndex = messages.findIndex(
        (item) => String(item.id || item._id) === String(message.id)
      );
      if (tempIndex !== -1) {
        if (duplicateIndex !== -1 && duplicateIndex !== tempIndex) {
          messages.splice(tempIndex, 1);
        } else {
          messages[tempIndex] = message;
        }
      } else if (duplicateIndex === -1) {
        messages.push(message);
      }
      state.messages[userId] = messages.sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
      );
      updateConversation(userId);
      renderMessages();
      renderChats();
      saveState();
    } catch (error) {
      console.error("Xabar yuborish xatosi:", error);
      const messages = state.messages[userId] || [];
      const failedMessage = messages.find(
        (item) => String(item.id || item._id) === tempId
      );
      if (failedMessage) {
        failedMessage.status = "failed";
        failedMessage.sendError = error.message;
      }
      renderMessages();
      saveState();
      showNotification(
        "Xabar yuborilmadi: " + error.message,
        "error"
      );
    }
  }
  function toggleMessageSelection(messageId) {
    const id = String(messageId);
    if (!id) return;
    const selected = state.selectedMessageIds;
    const index = selected.indexOf(id);
    if (index >= 0) {
      selected.splice(index, 1);
    } else {
      selected.push(id);
    }
    renderMessages();
    renderMessageSelectionBar();
  }
  function clearMessageSelection() {
    state.selectedMessageIds = [];
    renderMessages();
    renderMessageSelectionBar();
  }
  function renderMessageSelectionBar() {
    const bar = DOM.messageSelectionBar;
    const count = DOM.selectedMessageCount;
    if (!bar || !count) return;
    const total = state.selectedMessageIds.length;
    bar.hidden = total === 0;
    count.textContent = String(total);
  }
  async function deleteSelectedMessages() {
    const user = getSelectedUser();
    const messageIds = [...state.selectedMessageIds];
    if (!user || !messageIds.length) {
      showNotification("Avval o'chiriladigan xabarlarni tanlang.", "error");
      return;
    }
    if (state.isDeletingMessages) return;
    state.isDeletingMessages = true;
    const button = DOM.deleteSelectedMessagesButton;
    setButtonLoading(button, true, "O'chirilmoqda...");
    try {
      const conversation = await ensureServerConversation(user.id);
      const result = await apiRequest(
        `/api/conversations/${encodeURIComponent(conversation.serverId)}/messages`,
        {
          method: "DELETE",
          body: {
            messageIds
          }
        }
      );
      if (result.success === false) {
        throw new Error(result.message || "Xabarlarni o'chirib bo'lmadi.");
      }
      const deletedIds = new Set(
        (result.deletedIds || messageIds).map(String)
      );
      state.messages[user.id] = (state.messages[user.id] || []).filter((message) => {
        const id = String(message.id || message._id || "");
        return !deletedIds.has(id);
      });
      state.selectedMessageIds = [];
      updateConversation(user.id);
      renderMessages();
      renderChats();
      saveState();
      showNotification("Tanlangan xabarlar o'chirildi.");
    } catch (error) {
      console.error("Xabarlarni o'chirish xatosi:", error);
      showNotification(
        "Xabarlarni o'chirib bo'lmadi: " + error.message,
        "error"
      );
    } finally {
      state.isDeletingMessages = false;
      setButtonLoading(button, false);
    }
  }
  function renderMessages() {
    const user = getSelectedUser();
    if (!user) return;
    const messages = getConversationMessages(user.id);
    if (!Array.isArray(state.selectedMessageIds)) {
      state.selectedMessageIds = [];
    }
    if (!messages.length) {
      DOM.messagesList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-regular fa-message"></i>
                <h3>Suhbatni boshlang</h3>
                <p>
                    ${escapeHTML(user.name)} bilan birinchi xabaringizni yuboring.
                </p>
            </div>
        `;
      renderMessageSelectionBar();
      return;
    }
    let previousDate = "";
    DOM.messagesList.innerHTML = messages.map((message) => {
      const messageDate = formatDate(message.createdAt);
      let dateDivider = "";
      if (messageDate !== previousDate) {
        previousDate = messageDate;
        dateDivider = `
                <div class="message-date">
                    ${escapeHTML(messageDate)}
                </div>
            `;
      }
      const currentId = String(state.currentUser?.id || "");
      const outgoing = String(message.senderId) === currentId;
      const isSelected = state.selectedMessageIds.includes(
        String(message.id)
      );
      let content;
      if (message.type === "video-call") {
        const callData = message.callData || {};
        const callStatus = callData.status || "failed";
        const duration = Math.max(0, Number(callData.durationSeconds) || 0);
        const minutes = Math.floor(duration / 60);
        const seconds = duration % 60;
        const durationText = minutes > 0 ? minutes + " daqiqa " + seconds + " soniya" : seconds + " soniya";
        const labels = {
          completed: "Video qo'ng'iroq yakunlandi",
          missed: "O'tkazib yuborilgan qo'ng'iroq",
          declined: "Qo'ng'iroq rad etildi",
          failed: "Qo'ng'iroq amalga oshmadi",
          cancelled: "Qo'ng'iroq bekor qilindi"
        };
        const icons = {
          completed: "fa-check-circle",
          missed: "fa-phone-slash",
          declined: "fa-phone-slash",
          failed: "fa-circle-exclamation",
          cancelled: "fa-phone-slash"
        };
        content = '<div class="video-call-card ' + escapeHTML(callStatus) + '"><div class="video-call-icon"><i class="fa-solid ' + escapeHTML(icons[callStatus] || "fa-video") + '"></i></div><div class="video-call-details"><strong>' + escapeHTML(labels[callStatus] || "Video qo'ng'iroq") + "</strong>" + (callStatus === "completed" ? "<span>Davomiyligi: " + escapeHTML(durationText) + "</span>" : "") + "</div></div>";
      } else if (message.type === "image") {
        content = '<img class="message-image" src="' + escapeHTML(message.imageUrl || message.content || "") + '" alt="Yuborilgan rasm" loading="lazy">';
      } else {
        content = "<span>" + escapeHTML(message.content || "") + "</span>";
      }
      const statusIcon = outgoing && message.type !== "video-call" ? message.isRead ? '<i class="fa-solid fa-check-double message-status read"></i>' : '<i class="fa-solid fa-check message-status"></i>' : "";
      return `
            ${dateDivider}

            <div
                class="message-row
                ${outgoing ? "outgoing" : "incoming"}
                ${message.type === "video-call" ? "video-call-row" : ""}
                ${isSelected ? "message-selected" : ""}"
                data-message-id="${escapeHTML(message.id)}"
            >
                <div class="message-bubble">
                    <div class="message-content">
                        ${content}
                    </div>

                    <div class="message-meta">
                        <span class="message-time">
                            ${escapeHTML(formatTime(message.createdAt))}
                        </span>
                        ${statusIcon}
                    </div>
                </div>
            </div>
        `;
    }).join("");
    renderMessageSelectionBar();
    DOM.messagesContainer.scrollTop = DOM.messagesContainer.scrollHeight;
  }
  function updateComposerState() {
    const value = DOM.messageInput.value;
    DOM.messageLength.textContent = `${value.length}/${APP_CONFIG.maxMessageLength}`;
    DOM.sendMessageButton.disabled = !value.trim() && !selectedImageFile;
    DOM.messageInput.style.height = "auto";
    DOM.messageInput.style.height = `${Math.min(DOM.messageInput.scrollHeight, 130)}px`;
  }
  function handleSearch() {
    state.searchQuery = DOM.globalSearch.value;
    DOM.clearSearch.hidden = !state.searchQuery;
    renderPeople();
    renderOnlineUsers();
  }
  function searchMessages() {
    const query = DOM.messageSearchInput.value.trim().toLocaleLowerCase("uz");
    if (!query) {
      renderMessages();
      return;
    }
    const user = getSelectedUser();
    if (!user) return;
    const messages = getConversationMessages(user.id);
    const filtered = messages.filter((message) => {
      return String(message.content).toLocaleLowerCase("uz").includes(query);
    });
    if (!filtered.length) {
      DOM.messagesList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-solid fa-magnifying-glass"></i>
                <h3>Xabar topilmadi</h3>
                <p>Boshqa so'z bilan qidirib ko'ring.</p>
            </div>
        `;
      return;
    }
    const currentId = state.currentUser?.id || "guest-user";
    DOM.messagesList.innerHTML = filtered.map((message) => {
      const outgoing = message.senderId === currentId;
      const content = message.type === "image" ? `<img class="message-image" src="${escapeHTML(message.content)}" alt="Rasm">` : `<span>${escapeHTML(message.content)}</span>`;
      return `
            <div class="message-row ${outgoing ? "outgoing" : "incoming"}">
                <div class="message-bubble">
                    ${content}
                    <span class="message-time">
                        ${formatTime(message.createdAt)}
                    </span>
                </div>
            </div>
        `;
    }).join("");
  }
  async function handleIncomingSocketMessage(payload) {
    var _a;
    try {
      const rawMessage = payload?.message || payload?.data?.message || payload?.data || payload;
      const message = normalizeServerMessage(rawMessage);
      const currentId = String(state.currentUser?.id || "");
      const senderId = String(message.senderId || "");
      const receiverId = String(message.receiverId || "");
      if (!message.id || !senderId || !receiverId) {
        console.warn("Kelgan xabar ma'lumotlari noto'g'ri:", payload);
        return;
      }
      const isIncoming = receiverId === currentId;
      const chatUserId = isIncoming ? senderId : receiverId;
      const conversation = state.conversations.find(
        (item) => String(item.serverId || item.id) === String(message.conversationId)
      );
      if (conversation) {
        conversation.lastMessage = message.content;
        conversation.updatedAt = message.createdAt;
      }
      const selectedUser = getSelectedUser();
      const activeChatUserId = String(
        selectedUser?.id || selectedUser?._id || ""
      );
      const isActiveChat = activeChatUserId === chatUserId && !DOM.messagesContainer.hidden && document.visibilityState === "visible";
      (_a = state.messages)[chatUserId] || (_a[chatUserId] = []);
      const alreadyExists = state.messages[chatUserId].some(
        (item) => String(item.id || item._id) === String(message.id)
      );
      if (!alreadyExists) {
        state.messages[chatUserId].push(message);
      }
      if (isIncoming && !alreadyExists && !isActiveChat) {
        playMessageNotificationSound();
      }
      if (isIncoming && !alreadyExists && !isActiveChat && conversation) {
        conversation.unreadCount = (Number(conversation.unreadCount) || 0) + 1;
      }
      if (isActiveChat) {
        renderMessages();
        if (isIncoming) {
          try {
            await apiRequest(
              `/api/conversations/${encodeURIComponent(message.conversationId)}/read`,
              {
                method: "PATCH"
              }
            );
            if (conversation) {
              conversation.unreadCount = 0;
            }
          } catch (readError) {
            console.error(
              "Xabarni o'qilgan deb belgilash xatosi:",
              readError
            );
          }
        }
      }
      renderChats();
      saveState();
    } catch (error) {
      console.error(
        "Kelgan xabarni ko'rsatishda xato:",
        error
      );
    }
  }
  function openFilterModal() {
    DOM.filterModal.hidden = false;
  }
  function closeFilterModal() {
    DOM.filterModal.hidden = true;
  }
  function populateDistrictSelect(select, region, options = {}) {
    if (!select) return;
    const placeholder = options.placeholder || "Tumanni tanlang";
    const selectedValue = String(options.selectedValue || "").trim();
    const districts = [...REGION_DISTRICTS[region] || []];
    if (selectedValue && !districts.includes(selectedValue)) {
      districts.push(selectedValue);
    }
    select.innerHTML = `
        <option value="">${escapeHTML(placeholder)}</option>
        ${districts.map((district) => `
            <option value="${escapeHTML(district)}">
                ${escapeHTML(district)}
            </option>
        `).join("")}
    `;
    select.disabled = !region;
    if (selectedValue) {
      select.value = selectedValue;
    }
  }
  function updateDistrictOptions() {
    populateDistrictSelect(
      DOM.filterDistrict,
      DOM.filterRegion.value,
      { placeholder: "Barcha tumanlar" }
    );
  }
  function updateEditDistrictOptions() {
    populateDistrictSelect(
      DOM.editProfileDistrict,
      DOM.editProfileRegion.value
    );
  }
  function applyFilters(event) {
    event.preventDefault();
    const nextFilters = {
      gender: DOM.filterGender.value,
      ageMin: DOM.filterAgeMin.value,
      ageMax: DOM.filterAgeMax.value,
      region: DOM.filterRegion.value,
      district: DOM.filterDistrict.value,
      maritalStatus: DOM.filterMaritalStatus.value,
      intention: DOM.filterIntention.value,
      language: DOM.filterLanguage.value
    };
    if (nextFilters.ageMin && Number(nextFilters.ageMin) < 18) {
      showNotification("Yosh chegarasi 18 dan boshlanadi.", "error");
      return;
    }
    if (nextFilters.ageMax && Number(nextFilters.ageMax) < 18) {
      showNotification("Yosh chegarasi 18 dan boshlanadi.", "error");
      return;
    }
    if (nextFilters.ageMin && nextFilters.ageMax && Number(nextFilters.ageMin) > Number(nextFilters.ageMax)) {
      showNotification("Yosh oralig'i noto'g'ri kiritilgan.", "error");
      return;
    }
    state.filters = nextFilters;
    renderPeople();
    renderOnlineUsers();
    closeFilterModal();
    showNotification("Filtrlar qo'llanildi.");
  }
  function resetFilters() {
    state.filters = {
      gender: "",
      ageMin: "",
      ageMax: "",
      region: "",
      district: "",
      maritalStatus: "",
      intention: "",
      language: ""
    };
    DOM.filterForm.reset();
    updateDistrictOptions();
    renderPeople();
    renderOnlineUsers();
  }
  function switchTab(tabName) {
    state.activeTab = tabName;
    const tabs = {
      people: {
        button: DOM.peopleTab,
        panel: DOM.peoplePanel
      },
      blocked: {
        button: DOM.blockedTab,
        panel: DOM.blockedPanel
      }
    };
    Object.entries(tabs).forEach(([name, elements]) => {
      const isActive = name === tabName;
      elements.button.classList.toggle("active", isActive);
      elements.button.setAttribute(
        "aria-selected",
        String(isActive)
      );
      elements.panel.classList.toggle("active", isActive);
      elements.panel.hidden = !isActive;
    });
    if (tabName === "people") {
      renderUnifiedList();
    }
    if (tabName === "blocked") {
      renderBlockedUsers();
    }
  }
  var selectedImageFile = null;
  var selectedImagePreviewUrl = null;
  function handleImageUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];
    if (!allowedTypes.includes(file.type)) {
      showNotification(
        "Faqat JPG, PNG yoki WebP rasmlar qabul qilinadi.",
        "error"
      );
      event.target.value = "";
      return;
    }
    if (file.size > APP_CONFIG.maxImageSize) {
      showNotification(
        "Rasm hajmi 5 MB dan oshmasligi kerak.",
        "error"
      );
      event.target.value = "";
      return;
    }
    if (!state.selectedUserId) {
      showNotification("Avval suhbatdoshni tanlang.", "error");
      event.target.value = "";
      return;
    }
    selectedImageFile = file;
    if (selectedImagePreviewUrl) {
      URL.revokeObjectURL(selectedImagePreviewUrl);
    }
    selectedImagePreviewUrl = URL.createObjectURL(file);
    let preview = document.getElementById("imagePreview");
    if (!preview) {
      preview = document.createElement("div");
      preview.id = "imagePreview";
      preview.className = "image-preview";
      DOM.messageComposer.prepend(preview);
    }
    preview.innerHTML = `
        <img src="${selectedImagePreviewUrl}" alt="Tanlangan rasm">

        <button
            type="button"
            id="removeSelectedImage"
            aria-label="Rasmni bekor qilish"
        >
            <i class="fa-solid fa-xmark"></i>
        </button>
    `;
    preview.hidden = false;
    document.getElementById("removeSelectedImage").addEventListener("click", clearSelectedImage);
    updateComposerState();
    event.target.value = "";
  }
  function clearSelectedImage() {
    selectedImageFile = null;
    if (selectedImagePreviewUrl) {
      URL.revokeObjectURL(selectedImagePreviewUrl);
      selectedImagePreviewUrl = null;
    }
    document.getElementById("imagePreview")?.remove();
    if (DOM.imageUploadInput) {
      DOM.imageUploadInput.value = "";
    }
    updateComposerState();
  }
  async function blockSelectedUser() {
    const user = getSelectedUser();
    if (!user) return;
    try {
      const result = await apiRequest(
        `/api/users/${encodeURIComponent(user.id)}/block`,
        {
          method: "POST"
        }
      );
      if (result.success === false) {
        throw new Error(result.message || "Bloklash amalga oshmadi.");
      }
      if (!state.blockedUsers.some((id) => String(id) === String(user.id))) {
        state.blockedUsers.push(String(user.id));
      }
      state.selectedUserId = null;
      DOM.chatHeader.hidden = true;
      DOM.messagesContainer.hidden = true;
      DOM.messageComposer.hidden = true;
      DOM.welcomeScreen.hidden = false;
      DOM.profileContent.hidden = true;
      DOM.profileEmptyState.hidden = false;
      closeMobileChat();
      closeMobileProfile();
      renderPeople();
      renderOnlineUsers();
      renderChats();
      renderBlockedUsers();
      saveState();
      showNotification("Foydalanuvchi bloklandi.");
    } catch (error) {
      console.error("Bloklash xatosi:", error);
      showNotification(error.message || "Bloklashda xatolik yuz berdi.", "error");
    }
  }
  function reportSelectedUser() {
    const user = getSelectedUser();
    if (!user) return;
    const reason = window.prompt(
      `${user.name} haqida shikoyat sababini yozing:`
    );
    if (!reason || !reason.trim()) return;
    state.reportedUsers.push({
      id: createId("report"),
      userId: user.id,
      reason: reason.trim(),
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    saveState();
    showNotification("Shikoyat demo rejimida saqlandi.");
  }
  function closeMobileChat() {
    document.querySelector(".app-container")?.classList.remove("mobile-chat-open");
  }
  function closeMobileProfile() {
    DOM.profilePanel.classList.remove("mobile-profile-open");
  }
  function bindAuthEvents() {
    const requiredElements = [
      "openLoginButton",
      "openRegisterButton",
      "closeAuthModal",
      "authModal",
      "switchAuthMode",
      "registerForm",
      "loginForm",
      "logoutButton"
    ];
    for (const id of requiredElements) {
      if (!DOM[id]) {
        console.error(`HTML element topilmadi: #${id}`);
      }
    }
    DOM.openLoginButton?.addEventListener("click", () => {
      openAuthModal("login");
    });
    DOM.openRegisterButton?.addEventListener("click", () => {
      openAuthModal("register");
    });
    DOM.closeAuthModal?.addEventListener("click", closeAuthModal);
    DOM.authModal?.addEventListener("click", (event) => {
      if (event.target === DOM.authModal) {
        closeAuthModal();
      }
    });
    DOM.switchAuthMode?.addEventListener("click", () => {
      const isRegister = !DOM.registerForm.hidden;
      setAuthMode(isRegister ? "login" : "register");
    });
    DOM.registerForm?.addEventListener("submit", handleRegister);
    document.getElementById("requestTelegramCode")?.addEventListener("click", startTelegramRegistration);
    document.getElementById("forgotPasswordForm")?.addEventListener("submit", handlePasswordReset);
    document.getElementById("forgotRequestCode")?.addEventListener("click", requestPasswordResetCode);
    document.getElementById("forgotPasswordButton")?.addEventListener("click", () => {
      DOM.registerForm.hidden = true;
      DOM.loginForm.hidden = true;
      document.getElementById("forgotPasswordForm").hidden = false;
      document.querySelector(".auth-switch").hidden = true;
      DOM.authModalTitle.textContent = "Parolni tiklash";
      DOM.authModalDescription.textContent = "Telegram akkauntingizga yuborilgan kod orqali yangi parol o'rnating.";
    });
    document.getElementById("forgotBackButton")?.addEventListener("click", () => {
      passwordResetToken = "";
      document.getElementById("forgotPasswordForm").reset();
      document.getElementById("forgotResetFields").hidden = true;
      document.getElementById("forgotCode").required = false;
      document.getElementById("forgotNewPassword").required = false;
      document.getElementById("forgotConfirmPassword").required = false;
      setAuthMode("login");
    });
    document.getElementById("registerAvatar")?.addEventListener("change", (event) => {
      const file = event.target.files?.[0];
      normalizedRegisterAvatarFile = null;
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showNotification("Faqat rasm faylini tanlang.", "error");
        event.target.value = "";
        return;
      }
      if (file.size > 4 * 1024 * 1024) {
        showNotification("Rasm hajmi 4 MB dan oshmasin.", "error");
        event.target.value = "";
        return;
      }
      const preview = document.getElementById("registerAvatarPreview");
      const originalUrl = URL.createObjectURL(file);
      preview.onerror = async () => {
        preview.onerror = null;
        try {
          const formData = new FormData();
          formData.append("avatar", file);
          const response = await fetch(
            `${APP_CONFIG.apiBaseUrl}/api/avatar/preview`,
            {
              method: "POST",
              credentials: "include",
              body: formData
            }
          );
          if (!response.ok) {
            throw new Error("Rasmni qayta ishlash amalga oshmadi.");
          }
          const normalizedBlob = await response.blob();
          normalizedRegisterAvatarFile = new File(
            [normalizedBlob],
            (file.name.replace(/\.[^.]+$/, "") || "avatar") + ".jpg",
            { type: "image/jpeg", lastModified: Date.now() }
          );
          const normalizedUrl = URL.createObjectURL(normalizedBlob);
          preview.onload = () => URL.revokeObjectURL(normalizedUrl);
          preview.src = normalizedUrl;
          URL.revokeObjectURL(originalUrl);
        } catch (error) {
          console.error("Avatar preview fallback error:", error);
          URL.revokeObjectURL(originalUrl);
          showNotification(
            "Rasmni ko'rsatib bo'lmadi. Boshqa rasm tanlang.",
            "error"
          );
        }
      };
      preview.onload = () => URL.revokeObjectURL(originalUrl);
      preview.src = originalUrl;
    });
    DOM.loginForm?.addEventListener("submit", handleLogin);
    [DOM.registerForm, DOM.loginForm, document.getElementById("forgotPasswordForm")].forEach((form) => {
      form?.addEventListener("click", (event) => {
        const toggle = event.target.closest("[data-password-toggle]");
        if (!toggle) return;
        const input = document.getElementById(toggle.dataset.passwordToggle);
        if (!input) return;
        const visible = input.type === "password";
        input.type = visible ? "text" : "password";
        toggle.textContent = visible ? "\u{1F648}" : "\u{1F441}";
        toggle.setAttribute(
          "aria-label",
          visible ? "Parolni yashirish" : "Parolni ko'rsatish"
        );
      });
    });
    DOM.logoutButton?.addEventListener("click", handleLogout);
  }
  var faceVideoStream = null;
  var faceVideoRecorder = null;
  var faceVideoChunks = [];
  var faceVideoBlob = null;
  var faceVideoUrl = null;
  var faceVideoTimerInterval = null;
  var faceVideoStartedAt = 0;
  var faceVideoSession = 0;
  function faceVideoSetStatus(message) {
    if (DOM.faceVideoStatus) {
      DOM.faceVideoStatus.textContent = message;
    }
  }
  function faceVideoStopTracks() {
    if (faceVideoStream) {
      faceVideoStream.getTracks().forEach((track) => track.stop());
      faceVideoStream = null;
    }
    if (DOM.faceVideoLive) {
      DOM.faceVideoLive.srcObject = null;
    }
  }
  function faceVideoClearTimer() {
    if (faceVideoTimerInterval) {
      clearInterval(faceVideoTimerInterval);
      faceVideoTimerInterval = null;
    }
  }
  function faceVideoFormatTime(seconds) {
    const value = Math.max(0, Math.floor(seconds));
    return "00:" + String(value).padStart(2, "0");
  }
  function faceVideoUpdateTimer() {
    const elapsed = (Date.now() - faceVideoStartedAt) / 1e3;
    if (DOM.faceVideoTimer) {
      DOM.faceVideoTimer.textContent = faceVideoFormatTime(Math.min(elapsed, 3)) + " / 00:03";
    }
    if (elapsed >= 3) {
      faceVideoFinishRecording(true);
    }
  }
  function faceVideoResetPreview() {
    if (faceVideoUrl) {
      URL.revokeObjectURL(faceVideoUrl);
      faceVideoUrl = null;
    }
    faceVideoBlob = null;
    faceVideoChunks = [];
    if (DOM.faceVideoPreview) {
      DOM.faceVideoPreview.pause();
      DOM.faceVideoPreview.removeAttribute("src");
      DOM.faceVideoPreview.load();
      DOM.faceVideoPreview.hidden = true;
    }
    if (DOM.faceVideoLive) {
      DOM.faceVideoLive.hidden = false;
    }
    if (DOM.faceVideoPlaceholder) {
      DOM.faceVideoPlaceholder.hidden = false;
    }
    if (DOM.faceVideoStartButton) {
      DOM.faceVideoStartButton.hidden = true;
      DOM.faceVideoStartButton.disabled = false;
    }
    if (DOM.faceVideoStopButton) {
      DOM.faceVideoStopButton.disabled = true;
    }
    if (DOM.faceVideoRetakeButton) {
      DOM.faceVideoRetakeButton.hidden = true;
    }
    if (DOM.faceVideoConfirmButton) {
      DOM.faceVideoConfirmButton.disabled = true;
    }
    if (DOM.faceVideoTimer) {
      DOM.faceVideoTimer.textContent = "00:00 / 00:05";
    }
  }
  function faceVideoOpenModal() {
    if (!state.selectedUserId) {
      showNotification("Avval suhbatdoshni tanlang.", "error");
      return;
    }
    faceVideoSession++;
    faceVideoClearTimer();
    faceVideoStopTracks();
    if (faceVideoRecorder && faceVideoRecorder.state !== "inactive") {
      try {
        faceVideoRecorder.stop();
      } catch (error) {
      }
    }
    faceVideoRecorder = null;
    faceVideoResetPreview();
    DOM.faceVideoModal.hidden = false;
    faceVideoSetStatus("Kamera ochilmoqda. Video avtomatik yoziladi...");
    faceVideoStartRecording();
  }
  function faceVideoCloseModal() {
    faceVideoSession++;
    faceVideoClearTimer();
    const recorder = faceVideoRecorder;
    faceVideoRecorder = null;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch (error) {
      }
    }
    faceVideoStopTracks();
    faceVideoResetPreview();
    if (DOM.faceVideoModal) {
      DOM.faceVideoModal.hidden = true;
    }
  }
  async function faceVideoStartRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
      faceVideoSetStatus("Kamera ishlashi uchun HTTPS yoki localhost kerak.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      faceVideoSetStatus("Bu brauzer video yozishni qo\u2018llab-quvvatlamaydi.");
      return;
    }
    const session = ++faceVideoSession;
    try {
      faceVideoSetStatus("Kamera ochilmoqda...");
      faceVideoStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 640 },
          frameRate: { ideal: 24, max: 30 }
        }
      });
      if (session !== faceVideoSession) {
        faceVideoStopTracks();
        return;
      }
      DOM.faceVideoLive.srcObject = faceVideoStream;
      DOM.faceVideoLive.hidden = false;
      DOM.faceVideoPlaceholder.hidden = true;
      DOM.faceVideoPreview.hidden = true;
      await DOM.faceVideoLive.play();
      let mimeType = "";
      const mimeOptions = [
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp9,opus",
        "video/webm"
      ];
      for (const type of mimeOptions) {
        if (MediaRecorder.isTypeSupported(type)) {
          mimeType = type;
          break;
        }
      }
      faceVideoRecorder = mimeType ? new MediaRecorder(faceVideoStream, { mimeType }) : new MediaRecorder(faceVideoStream);
      faceVideoChunks = [];
      faceVideoStartedAt = Date.now();
      const recorder = faceVideoRecorder;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          faceVideoChunks.push(event.data);
        }
      };
      recorder.onerror = () => {
        faceVideoSetStatus("Video yozishda xatolik yuz berdi.");
        faceVideoClearTimer();
        faceVideoStopTracks();
        if (DOM.faceVideoStartButton) {
          DOM.faceVideoStartButton.disabled = false;
        }
        if (DOM.faceVideoStopButton) {
          DOM.faceVideoStopButton.disabled = true;
        }
      };
      recorder.onstop = () => {
        if (session !== faceVideoSession) return;
        faceVideoClearTimer();
        faceVideoStopTracks();
        faceVideoBlob = new Blob(faceVideoChunks, {
          type: recorder.mimeType || "video/webm"
        });
        faceVideoRecorder = null;
        if (!faceVideoBlob.size) {
          faceVideoSetStatus("Video yozilmadi. Qayta urinib ko\u2018ring.");
          return;
        }
        faceVideoUrl = URL.createObjectURL(faceVideoBlob);
        DOM.faceVideoPreview.src = faceVideoUrl;
        DOM.faceVideoPreview.hidden = false;
        DOM.faceVideoLive.hidden = true;
        DOM.faceVideoPlaceholder.hidden = true;
        DOM.faceVideoStartButton.hidden = true;
        DOM.faceVideoStopButton.disabled = true;
        DOM.faceVideoRetakeButton.hidden = false;
        DOM.faceVideoConfirmButton.disabled = false;
        faceVideoSetStatus("Video tayyor. Ko\u2018rib chiqing yoki qayta yozing.");
      };
      recorder.start(250);
      DOM.faceVideoStartButton.disabled = true;
      DOM.faceVideoStopButton.disabled = false;
      faceVideoSetStatus("Video yozilmoqda... Maksimal 3 soniya.");
      faceVideoTimerInterval = setInterval(faceVideoUpdateTimer, 200);
    } catch (error) {
      faceVideoStopTracks();
      if (session === faceVideoSession) {
        faceVideoSetStatus(
          "Kameraga ruxsat berilmadi yoki kamera ochilmadi. Ruxsatlarni tekshiring."
        );
        DOM.faceVideoStartButton.disabled = false;
        DOM.faceVideoStopButton.disabled = true;
      }
      console.error("Face-to-Chat kamera xatosi:", error);
    }
  }
  function faceVideoFinishRecording(force = false) {
    if (!faceVideoRecorder || faceVideoRecorder.state === "inactive") {
      return;
    }
    const elapsed = (Date.now() - faceVideoStartedAt) / 1e3;
    faceVideoClearTimer();
    if (DOM.faceVideoStopButton) {
      DOM.faceVideoStopButton.disabled = true;
    }
    faceVideoSetStatus("Video tayyorlanmoqda...");
    try {
      faceVideoRecorder.stop();
    } catch (error) {
      console.error("Video to\u2018xtatish xatosi:", error);
      faceVideoSetStatus("Videoni to\u2018xtatishda xatolik yuz berdi.");
    }
  }
  function faceVideoRetake() {
    faceVideoSession++;
    faceVideoClearTimer();
    const oldRecorder = faceVideoRecorder;
    faceVideoRecorder = null;
    if (oldRecorder && oldRecorder.state !== "inactive") {
      try {
        oldRecorder.stop();
      } catch (error) {
      }
    }
    faceVideoStopTracks();
    faceVideoResetPreview();
    faceVideoSetStatus("Qayta video yozilmoqda...");
    faceVideoStartRecording();
  }
  async function faceVideoConfirm() {
    if (!faceVideoBlob || !faceVideoBlob.size) {
      faceVideoSetStatus("Avval video yozing.");
      return;
    }
    if (!state.isAuthenticated || !state.currentUser) {
      faceVideoSetStatus("Avval hisobingizga kiring.");
      return;
    }
    if (faceVideoBlob.size > 15 * 1024 * 1024) {
      faceVideoSetStatus("Video hajmi 15 MB dan oshmasligi kerak.");
      return;
    }
    const targetUserId = String(state.selectedUserId || "");
    if (!targetUserId) {
      faceVideoSetStatus("Avval suhbatdoshni tanlang.");
      return;
    }
    const button = DOM.faceVideoConfirmButton;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      faceVideoSetStatus("Suhbat ma'lumotlari tekshirilmoqda...");
      const conversation = await ensureServerConversation(targetUserId);
      if (!conversation?.serverId) {
        throw new Error("Server suhbat ID si topilmadi.");
      }
      const contentType = String(faceVideoBlob.type || "video/webm").split(";")[0].trim().toLowerCase();
      if (!["video/webm", "video/mp4"].includes(contentType)) {
        throw new Error("Video formati qo'llab-quvvatlanmaydi.");
      }
      faceVideoSetStatus("Xavfsiz yuklash manzili olinmoqda...");
      const uploadInfo = await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/upload-url`,
        {
          method: "POST",
          body: { contentType }
        }
      );
      if (!uploadInfo?.uploadUrl || !uploadInfo?.headers) {
        throw new Error("Server yuklash manzilini qaytarmadi.");
      }
      faceVideoSetStatus("Video maxfiy R2 omboriga yuklanmoqda...");
      const uploadResponse = await fetch(uploadInfo.uploadUrl, {
        method: "PUT",
        headers: uploadInfo.headers,
        body: faceVideoBlob
      });
      if (!uploadResponse.ok) {
        throw new Error("R2 yuklash xatosi: HTTP " + uploadResponse.status);
      }
      faceVideoSetStatus("Video serverda tekshirilmoqda...");
      await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/confirm`,
        {
          method: "POST",
          body: {}
        }
      );
      faceVideoSetStatus("Video muvaffaqiyatli yuklandi va tasdiqlandi.");
      await refreshFaceChatPanel(targetUserId);
      faceVideoCloseModal();
      showNotification("Video Face-to-Chat uchun muvaffaqiyatli yuborildi.");
      console.log("Face-to-Chat video R2 ga yuklandi:", {
        conversationId: conversation.serverId,
        size: faceVideoBlob.size,
        type: contentType
      });
    } catch (error) {
      console.error("Face-to-Chat video yuklash xatosi:", error);
      faceVideoSetStatus(
        error.message || "Video yuborishda xatolik yuz berdi."
      );
      showNotification(error.message || "Videoni yuborib bo'lmadi.");
    } finally {
      if (button) button.disabled = false;
    }
  }
  var faceChatUnlockAnimations = /* @__PURE__ */ new Map();
  async function playFaceChatUnlockAnimation(userId, conversationId) {
    const key = String(conversationId);
    if (faceChatUnlockAnimations.has(key)) {
      return faceChatUnlockAnimations.get(key);
    }
    const conversation = getConversation(userId);
    if (!conversation || String(conversation.serverId) !== key || String(state.selectedUserId) !== String(userId)) {
      return false;
    }
    const stage = DOM.faceChatStage;
    if (!stage || stage.hidden) {
      await refreshFaceChatPanel(userId);
      return false;
    }
    const animationPromise = (async () => {
      stage.classList.add("is-unlocking");
      await new Promise((resolve) => window.setTimeout(resolve, 1700));
      stage.classList.remove("is-unlocking");
      await refreshFaceChatPanel(userId);
      showNotification(
        "Tabriklaymiz! Maroqli suhbat! \u2764\uFE0F",
        "success"
      );
      return true;
    })();
    faceChatUnlockAnimations.set(key, animationPromise);
    try {
      return await animationPromise;
    } finally {
      faceChatUnlockAnimations.delete(key);
    }
  }
  async function faceChatGiveConsent() {
    const userId = state.selectedUserId;
    if (!userId || !state.isAuthenticated) return;
    try {
      const conversation = await ensureServerConversation(userId);
      const result = await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/consent`,
        { method: "POST", body: {} }
      );
      if (result.unlocked || result.status === "unlocked") {
        await playFaceChatUnlockAnimation(
          userId,
          conversation.serverId
        );
      } else {
        await refreshFaceChatPanel(userId);
        showNotification(
          "Roziligingiz yuborildi. Suhbatdoshingiz javobi kutilmoqda.",
          "success"
        );
      }
    } catch (error) {
      console.error("Face-to-Chat rozilik xatosi:", error);
      showNotification(
        error.message || "Rozilik yuborilmadi.",
        "error"
      );
    }
  }
  async function faceChatDecline() {
    const userId = state.selectedUserId;
    if (!userId || !state.isAuthenticated) return;
    const confirmed = window.confirm(
      "Tanishuv taklifini rad etmoqchimisiz? Yuklangan videolar o'chiriladi."
    );
    if (!confirmed) return;
    try {
      const conversation = await ensureServerConversation(userId);
      await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/decline`,
        { method: "POST", body: {} }
      );
      await refreshFaceChatPanel(userId);
      showNotification(
        "Tanishuv taklifi rad etildi.",
        "success"
      );
    } catch (error) {
      console.error("Face-to-Chat rad etish xatosi:", error);
      showNotification(
        error.message || "Taklifni rad etib bo'lmadi.",
        "error"
      );
    }
  }
  async function faceChatRestart() {
    const userId = state.selectedUserId;
    if (!userId || !state.isAuthenticated) return;
    if (!window.confirm("Yangi Face-to-Chat taklifini yubormoqchimisiz? Taklif 24 soat amal qiladi.")) return;
    const button = DOM.faceChatRestartButton;
    if (button) button.disabled = true;
    try {
      const conversation = await ensureServerConversation(userId);
      await apiRequest(
        `/api/face-chat/${encodeURIComponent(conversation.serverId)}/restart`,
        { method: "POST", body: {} }
      );
      await refreshFaceChatPanel(userId);
      showNotification("Yangi Face-to-Chat taklifi yuborildi.", "success");
    } catch (error) {
      console.error("Face-to-Chat qayta taklif xatosi:", error);
      showNotification(error.message || "Yangi taklif yuborilmadi.", "error");
      if (button) button.disabled = false;
    }
  }
  function bindEvents() {
    bindAuthEvents();
    console.log("DOM elementlarini tekshirish boshlandi:");
    Object.entries(DOM).forEach(([key, element]) => {
      if (element === null) {
        console.error("TOPILMAGAN HTML ELEMENT:", key);
      }
    });
    DOM.peopleTab?.addEventListener("click", () => {
      switchTab("people");
    });
    DOM.blockedTab?.addEventListener("click", () => {
      switchTab("blocked");
    });
    DOM.globalSearch?.addEventListener("input", handleSearch);
    DOM.clearSearch?.addEventListener("click", () => {
      DOM.globalSearch.value = "";
      handleSearch();
      DOM.globalSearch.focus();
    });
    DOM.peopleList?.addEventListener("click", (event) => {
      const card = event.target.closest("[data-user-id]");
      if (card) openChat(card.dataset.userId);
    });
    DOM.peopleList?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target.closest("[data-user-id]");
      if (!card) return;
      event.preventDefault();
      openChat(card.dataset.userId);
    });
    DOM.chatList?.addEventListener("click", (event) => {
      const item = event.target.closest("[data-user-id]");
      if (item) openChat(item.dataset.userId);
    });
    DOM.chatList?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const item = event.target.closest("[data-user-id]");
      if (!item) return;
      event.preventDefault();
      openChat(item.dataset.userId);
    });
    DOM.blockedList?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-unblock-user-id]");
      if (!button) return;
      unblockUser(button.dataset.unblockUserId);
    });
    DOM.messagesList?.addEventListener("click", (event) => {
      const row = event.target.closest("[data-message-id]");
      if (!row) return;
      toggleMessageSelection(row.dataset.messageId);
    });
    DOM.cancelMessageSelectionButton?.addEventListener("click", () => {
      clearMessageSelection();
    });
    DOM.deleteSelectedMessagesButton?.addEventListener("click", () => {
      deleteSelectedMessages();
    });
    DOM.sendMessageButton?.addEventListener("click", () => {
      if (selectedImageFile) {
        sendMessage("", "image");
        return;
      }
      sendMessage(DOM.messageInput.value, "text");
    });
    DOM.messageInput?.addEventListener("input", updateComposerState);
    DOM.messageInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!DOM.sendMessageButton.disabled) {
          sendMessage(DOM.messageInput.value);
        }
      }
    });
    DOM.filterButton?.addEventListener("click", openFilterModal);
    DOM.closeFilterModal?.addEventListener("click", closeFilterModal);
    DOM.filterModal?.addEventListener("click", (event) => {
      if (event.target === DOM.filterModal) {
        closeFilterModal();
      }
    });
    DOM.filterForm?.addEventListener("submit", applyFilters);
    DOM.filterForm?.addEventListener("reset", () => {
      window.setTimeout(resetFilters, 0);
    });
    DOM.filterRegion?.addEventListener("change", updateDistrictOptions);
    DOM.editProfileRegion?.addEventListener("change", updateEditDistrictOptions);
    DOM.editProfileMaritalStatus?.addEventListener("change", updateChildrenCountVisibility);
    DOM.attachImageButton?.addEventListener("click", () => {
      if (!state.selectedUserId) {
        showNotification("Avval suhbatdoshni tanlang.", "error");
        return;
      }
      DOM.imageUploadInput.click();
    });
    DOM.imageUploadInput?.addEventListener("change", handleImageUpload);
    DOM.emojiButton?.addEventListener("click", toggleEmojiPicker);
    DOM.emojiCategories?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      renderEmojiCategory(button.dataset.category);
    });
    DOM.emojiGrid?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-emoji]");
      if (!button) return;
      insertSelectedEmoji(button.dataset.emoji);
    });
    document.addEventListener("click", (event) => {
      if (!DOM.emojiPicker || DOM.emojiPicker.hidden) return;
      if (DOM.emojiPicker.contains(event.target) || DOM.emojiButton?.contains(event.target)) return;
      DOM.emojiPicker.hidden = true;
    });
    DOM.faceVideoButton?.addEventListener("click", videoCallStart);
    DOM.videoCallAcceptButton?.addEventListener("click", videoCallAcceptIncoming);
    DOM.videoCallDeclineButton?.addEventListener("click", videoCallDeclineIncoming);
    DOM.videoCallEndButton?.addEventListener("click", () => videoCallEnd(true));
    DOM.videoCallCloseButton?.addEventListener("click", () => {
      if (videoCallPendingIncoming && !videoCallConversationId) {
        videoCallDeclineIncoming();
      } else {
        videoCallEnd(true);
      }
    });
    DOM.videoCallMicButton?.addEventListener("click", () => {
      if (!videoCallLocalStream) return;
      videoCallMicEnabled = !videoCallMicEnabled;
      videoCallLocalStream.getAudioTracks().forEach((track) => {
        track.enabled = videoCallMicEnabled;
      });
      DOM.videoCallMicButton.innerHTML = videoCallMicEnabled ? '<i class="fa-solid fa-microphone"></i> Mikrofon' : '<i class="fa-solid fa-microphone-slash"></i> Ovoz o\u2018chiq';
    });
    DOM.videoCallCameraButton?.addEventListener("click", () => {
      if (!videoCallLocalStream) return;
      videoCallCameraEnabled = !videoCallCameraEnabled;
      videoCallLocalStream.getVideoTracks().forEach((track) => {
        track.enabled = videoCallCameraEnabled;
      });
      DOM.videoCallCameraButton.innerHTML = videoCallCameraEnabled ? '<i class="fa-solid fa-video"></i> Kamera' : '<i class="fa-solid fa-video-slash"></i> Kamera o\u2018chiq';
    });
    DOM.videoCallModal?.addEventListener("click", (event) => {
      if (event.target !== DOM.videoCallModal) return;
      if (videoCallPendingIncoming && !videoCallConversationId) {
        videoCallDeclineIncoming();
      } else {
        videoCallEnd(true);
      }
    });
    DOM.faceChatRecordButton?.addEventListener("click", faceVideoOpenModal);
    DOM.faceVideoCloseButton?.addEventListener("click", faceVideoCloseModal);
    DOM.faceVideoStartButton?.addEventListener("click", faceVideoStartRecording);
    DOM.faceVideoStopButton?.addEventListener("click", () => faceVideoFinishRecording(false));
    DOM.faceVideoRetakeButton?.addEventListener("click", faceVideoRetake);
    DOM.faceVideoConfirmButton?.addEventListener("click", faceVideoConfirm);
    DOM.faceChatConsentButton?.addEventListener("click", faceChatGiveConsent);
    DOM.faceChatDeclineButton?.addEventListener("click", faceChatDecline);
    DOM.faceChatRestartButton?.addEventListener("click", faceChatRestart);
    DOM.faceChatMyPlayButton?.addEventListener("click", async () => {
      try {
        DOM.faceChatMyVideo.muted = false;
        DOM.faceChatMyVideo.volume = 1;
        await DOM.faceChatMyVideo.play();
      } catch (error) {
        console.error("O'z videosini ijro etish xatosi:", error);
        showNotification("Videoni ijro etib bo'lmadi.", "error");
      }
    });
    DOM.faceChatTheirPlayButton?.addEventListener("click", async () => {
      try {
        DOM.faceChatTheirVideo.muted = false;
        DOM.faceChatTheirVideo.volume = 1;
        await DOM.faceChatTheirVideo.play();
      } catch (error) {
        console.error("Suhbatdosh videosini ijro etish xatosi:", error);
        showNotification("Videoni ijro etib bo'lmadi.", "error");
      }
    });
    DOM.faceVideoModal?.addEventListener("click", (event) => {
      if (event.target === DOM.faceVideoModal) {
        faceVideoCloseModal();
      }
    });
    DOM.openProfilePanelButton?.addEventListener("click", () => {
      if (!state.selectedUserId) return;
      DOM.profilePanel?.classList.add("mobile-profile-open");
    });
    DOM.profileMessageButton?.addEventListener("click", () => {
      const user = getSelectedUser();
      if (user) {
        closeMobileProfile();
        openChat(user.id);
      }
    });
    DOM.closeProfilePanel?.addEventListener("click", closeMobileProfile);
    DOM.reportUserButton?.addEventListener("click", reportSelectedUser);
    DOM.blockUserButton?.addEventListener("click", blockSelectedUser);
    DOM.profileMoreButton?.addEventListener("click", () => {
      openProfile(state.selectedUserId);
    });
    DOM.searchMessagesButton?.addEventListener("click", () => {
      DOM.messageSearchBar.hidden = !DOM.messageSearchBar.hidden;
      if (!DOM.messageSearchBar.hidden) {
        DOM.messageSearchInput.focus();
      } else {
        DOM.messageSearchInput.value = "";
        renderMessages();
      }
    });
    DOM.closeMessageSearch?.addEventListener("click", () => {
      DOM.messageSearchBar.hidden = true;
      DOM.messageSearchInput.value = "";
      renderMessages();
    });
    DOM.messageSearchInput?.addEventListener("input", searchMessages);
    DOM.mobileBackButton?.addEventListener("click", closeMobileChat);
    DOM.myProfileButton?.addEventListener("click", () => {
      if (state.currentUser) {
        openMyProfileEditor();
      } else {
        openAuthModal("login");
      }
    });
    DOM.closeEditProfileModal?.addEventListener("click", closeMyProfileEditor);
    DOM.editProfileModal?.addEventListener("click", (event) => {
      if (event.target === DOM.editProfileModal) {
        closeMyProfileEditor();
      }
    });
    DOM.editProfileForm?.addEventListener("submit", saveMyProfile);
    DOM.settingsButton?.addEventListener("click", () => {
      showNotification("Sozlamalar bo'limi keyingi bosqichda yaratiladi.");
    });
    DOM.privacyButton?.addEventListener("click", () => {
      showNotification("Maxfiylik sozlamalari keyingi bosqichda yaratiladi.");
    });
    DOM.chatMoreButton?.addEventListener("click", () => {
      openProfile(state.selectedUserId);
    });
    DOM.callButton?.addEventListener("click", () => {
      showNotification("Qo'ng'iroq funksiyasi keyingi bosqichda qo'shiladi.");
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      closeAuthModal();
      closeFilterModal();
      closeMobileProfile();
      closeMobileChat();
      closeMyProfileEditor();
    });
  }
  function updateChildrenCountVisibility() {
    const isDivorced = DOM.editProfileMaritalStatus.value === "divorced";
    DOM.editProfileChildrenCountGroup.hidden = !isDivorced;
    DOM.editProfileChildrenCount.required = isDivorced;
    if (!isDivorced) {
      DOM.editProfileChildrenCount.value = "";
    }
  }
  async function openMyProfileEditor() {
    try {
      const result = await apiRequest("/api/profile");
      const user = normalizeUserResponse(result);
      state.currentUser = user;
      updateAuthInterface();
      if (!user || !user.id) {
        showNotification("Profil ma'lumotlarini olishda xatolik.", "error");
        return;
      }
      DOM.editProfileName.value = user.name || "";
      DOM.editProfileAge.value = user.age || "";
      DOM.editProfileGender.value = user.gender || "male";
      DOM.editProfileRegion.value = user.region || "";
      populateDistrictSelect(
        DOM.editProfileDistrict,
        DOM.editProfileRegion.value,
        {
          selectedValue: user.district || "",
          placeholder: "Tumanni tanlang"
        }
      );
      DOM.editProfileMaritalStatus.value = user.maritalStatus || "";
      DOM.editProfileChildrenCount.value = user.childrenCount || "";
      updateChildrenCountVisibility();
      DOM.editProfileBio.value = user.bio || "";
      DOM.editProfileInterests.value = Array.isArray(user.interests) ? user.interests.join(", ") : "";
      DOM.editProfileLanguages.value = Array.isArray(user.languages) ? user.languages.join(", ") : "";
      DOM.editProfileIntention.value = user.intention || "communication";
      DOM.editProfileAvatar.value = "";
      DOM.editProfileAvatar.required = !user.hasAvatar;
      DOM.editProfileModal.hidden = false;
    } catch (error) {
      console.error("Profilni ochishda xatolik:", error);
      showNotification(
        error.message || "Profilni yuklab bo'lmadi.",
        "error"
      );
    }
  }
  function closeMyProfileEditor() {
    if (!DOM.editProfileModal) return;
    if (state.requireProfileCompletion) {
      showNotification("Avval profilingizni to'liq to'ldiring.", "error");
      return;
    }
    DOM.editProfileModal.hidden = true;
  }
  async function saveMyProfile(event) {
    event.preventDefault();
    const button = DOM.saveProfileButton;
    if (button.disabled) return;
    const formData = new FormData();
    formData.append("name", DOM.editProfileName.value.trim());
    formData.append("age", DOM.editProfileAge.value);
    formData.append("gender", DOM.editProfileGender.value);
    formData.append("region", DOM.editProfileRegion.value);
    formData.append("district", DOM.editProfileDistrict.value.trim());
    formData.append("maritalStatus", DOM.editProfileMaritalStatus.value);
    formData.append("childrenCount", DOM.editProfileChildrenCount.value);
    formData.append("bio", DOM.editProfileBio.value.trim());
    const interests = DOM.editProfileInterests.value.split(",").map((item) => item.trim()).filter(Boolean);
    const languages = DOM.editProfileLanguages.value.split(",").map((item) => item.trim()).filter(Boolean);
    formData.append("interests", JSON.stringify(interests));
    formData.append("languages", JSON.stringify(languages));
    formData.append("intention", DOM.editProfileIntention.value);
    const avatarFile = DOM.editProfileAvatar.files[0];
    if (avatarFile) {
      formData.append("avatar", avatarFile);
    }
    try {
      button.disabled = true;
      button.textContent = "Saqlanmoqda...";
      const result = await apiRequest("/api/profile", {
        method: "PUT",
        body: formData
      });
      if (!result.user) {
        throw new Error("Server yangilangan profilni qaytarmadi.");
      }
      state.currentUser = normalizeUserResponse(result.user);
      if (state.requireProfileCompletion && !isProfileComplete(state.currentUser)) {
        throw new Error("Profilni to'liq to'ldiring.");
      }
      updateAuthInterface();
      const pendingChatUserId = state.pendingChatUserId;
      state.requireProfileCompletion = false;
      state.pendingChatUserId = null;
      closeMyProfileEditor();
      showNotification(
        result.message || "Profil muvaffaqiyatli yangilandi."
      );
      if (pendingChatUserId) {
        openChat(pendingChatUserId);
      }
    } catch (error) {
      console.error("Profilni saqlashda xatolik:", error);
      showNotification(
        error.message || "Profilni saqlashda xatolik yuz berdi.",
        "error"
      );
    } finally {
      button.disabled = false;
      button.textContent = "Saqlash";
    }
  }
  async function initializeApp() {
    cacheDOM();
    loadState();
    bindEvents();
    updateDistrictOptions();
    updateComposerState();
    switchTab("people");
    updateAuthInterface();
    renderPeople();
    renderOnlineUsers();
    renderChats();
    await restoreSession();
    if (!state.isAuthenticated) {
      restorePendingRegistrationState();
    }
    if (state.isAuthenticated) {
      initializeSocketConnection();
    }
    initializePushNotifications();
    await loadUsersFromServer();
    updateAuthInterface();
    renderPeople();
    renderOnlineUsers();
    renderChats();
    console.log("Muloq frontend ishga tushdi.");
  }
  document.addEventListener("DOMContentLoaded", initializeApp);
})();
/*! Bundled license information:

@capacitor/core/dist/index.js:
  (*! Capacitor: https://capacitorjs.com/ - MIT License *)
*/
