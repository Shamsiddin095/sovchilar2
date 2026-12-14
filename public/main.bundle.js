(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // node_modules/@capacitor/core/dist/index.js
  var ExceptionCode, CapacitorException, getPlatformId, createCapacitor, initCapacitorGlobal, Capacitor, registerPlugin, WebPlugin, encode, decode, CapacitorCookiesPluginWeb, CapacitorCookies, readBlobAsBase64, normalizeHttpHeaders, buildUrlParams, buildRequestInit, CapacitorHttpPluginWeb, CapacitorHttp, SystemBarsStyle, SystemBarType, SystemBarsPluginWeb, SystemBars;
  var init_dist = __esm({
    "node_modules/@capacitor/core/dist/index.js"() {
      (function(ExceptionCode2) {
        ExceptionCode2["Unimplemented"] = "UNIMPLEMENTED";
        ExceptionCode2["Unavailable"] = "UNAVAILABLE";
      })(ExceptionCode || (ExceptionCode = {}));
      CapacitorException = class extends Error {
        constructor(message, code, data) {
          super(message);
          this.message = message;
          this.code = code;
          this.data = data;
        }
      };
      getPlatformId = (win) => {
        var _a, _b;
        if (win === null || win === void 0 ? void 0 : win.androidBridge) {
          return "android";
        } else if ((_b = (_a = win === null || win === void 0 ? void 0 : win.webkit) === null || _a === void 0 ? void 0 : _a.messageHandlers) === null || _b === void 0 ? void 0 : _b.bridge) {
          return "ios";
        } else {
          return "web";
        }
      };
      createCapacitor = (win) => {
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
      initCapacitorGlobal = (win) => win.Capacitor = createCapacitor(win);
      Capacitor = /* @__PURE__ */ initCapacitorGlobal(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : {});
      registerPlugin = Capacitor.registerPlugin;
      WebPlugin = class {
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
      encode = (str) => encodeURIComponent(str).replace(/%(2[346B]|5E|60|7C)/g, decodeURIComponent).replace(/[()]/g, escape);
      decode = (str) => str.replace(/(%[\dA-F]{2})+/gi, decodeURIComponent);
      CapacitorCookiesPluginWeb = class extends WebPlugin {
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
      CapacitorCookies = registerPlugin("CapacitorCookies", {
        web: () => new CapacitorCookiesPluginWeb()
      });
      readBlobAsBase64 = async (blob) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const base64String = reader.result;
          resolve(base64String.indexOf(",") >= 0 ? base64String.split(",")[1] : base64String);
        };
        reader.onerror = (error) => reject(error);
        reader.readAsDataURL(blob);
      });
      normalizeHttpHeaders = (headers = {}) => {
        const originalKeys = Object.keys(headers);
        const loweredKeys = Object.keys(headers).map((k) => k.toLocaleLowerCase());
        const normalized = loweredKeys.reduce((acc, key, index) => {
          acc[key] = headers[originalKeys[index]];
          return acc;
        }, {});
        return normalized;
      };
      buildUrlParams = (params, shouldEncode = true) => {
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
      buildRequestInit = (options, extra = {}) => {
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
      CapacitorHttpPluginWeb = class extends WebPlugin {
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
      CapacitorHttp = registerPlugin("CapacitorHttp", {
        web: () => new CapacitorHttpPluginWeb()
      });
      (function(SystemBarsStyle2) {
        SystemBarsStyle2["Dark"] = "DARK";
        SystemBarsStyle2["Light"] = "LIGHT";
        SystemBarsStyle2["Default"] = "DEFAULT";
      })(SystemBarsStyle || (SystemBarsStyle = {}));
      (function(SystemBarType2) {
        SystemBarType2["StatusBar"] = "StatusBar";
        SystemBarType2["NavigationBar"] = "NavigationBar";
      })(SystemBarType || (SystemBarType = {}));
      SystemBarsPluginWeb = class extends WebPlugin {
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
      SystemBars = registerPlugin("SystemBars", {
        web: () => new SystemBarsPluginWeb()
      });
    }
  });

  // node_modules/@capacitor/app/dist/esm/web.js
  var web_exports = {};
  __export(web_exports, {
    AppWeb: () => AppWeb
  });
  var AppWeb;
  var init_web = __esm({
    "node_modules/@capacitor/app/dist/esm/web.js"() {
      init_dist();
      AppWeb = class extends WebPlugin {
        constructor() {
          super();
          this.handleVisibilityChange = () => {
            const data = {
              isActive: document.hidden !== true
            };
            this.notifyListeners("appStateChange", data);
            if (document.hidden) {
              this.notifyListeners("pause", null);
            } else {
              this.notifyListeners("resume", null);
            }
          };
          document.addEventListener("visibilitychange", this.handleVisibilityChange, false);
        }
        exitApp() {
          throw this.unimplemented("Not implemented on web.");
        }
        async getInfo() {
          throw this.unimplemented("Not implemented on web.");
        }
        async getLaunchUrl() {
          return { url: "" };
        }
        async getState() {
          return { isActive: document.hidden !== true };
        }
        async minimizeApp() {
          throw this.unimplemented("Not implemented on web.");
        }
        async toggleBackButtonHandler() {
          throw this.unimplemented("Not implemented on web.");
        }
        async toggleEdgeGestureHandler() {
          throw this.unimplemented("Not implemented on web.");
        }
        async getAppLanguage() {
          return {
            value: navigator.language.split("-")[0].toLowerCase()
          };
        }
      };
    }
  });

  // public/main.js
  init_dist();

  // node_modules/@capacitor/app/dist/esm/index.js
  init_dist();
  var App = registerPlugin("App", {
    web: () => Promise.resolve().then(() => (init_web(), web_exports)).then((m) => new m.AppWeb())
  });

  // node_modules/@capacitor/push-notifications/dist/esm/index.js
  init_dist();
  var PushNotifications = registerPlugin("PushNotifications", {});

  // public/main.js
  var muloqSocket = null;
  window.getMuloqSocket = () => muloqSocket;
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
  var pushListenersRegistered = false;
  var pushRegistrationInProgress = false;
  var pendingPushToken = "";
  var devicePushToken = "";
  var pushTokenSyncedForUserId = "";
  var pushTokenSyncInProgress = false;
  async function syncPendingPushToken() {
    if (!Capacitor.isNativePlatform() || !state.isAuthenticated || !state.currentUser) return false;
    const token = pendingPushToken || devicePushToken;
    const userId = String(state.currentUser.id || state.currentUser._id || "");
    if (!token || !userId || pushTokenSyncInProgress) return false;
    if (pushTokenSyncedForUserId === userId && !pendingPushToken) return true;
    pushTokenSyncInProgress = true;
    try {
      await apiRequest("/api/push-token", {
        method: "POST",
        body: { token }
      });
      console.log("[FCM] Token joriy hisobga saqlandi.");
      devicePushToken = token;
      pendingPushToken = "";
      pushTokenSyncedForUserId = userId;
      return true;
    } catch (error) {
      pendingPushToken = token;
      console.error("[FCM] Tokenni serverga saqlash xatosi; keyin qayta uriniladi:", error);
      return false;
    } finally {
      pushTokenSyncInProgress = false;
    }
  }
  async function initializePushNotifications() {
    if (!Capacitor.isNativePlatform() || !state.isAuthenticated || !state.currentUser) return;
    if (pushNotificationsInitialized) {
      void syncPendingPushToken();
      return;
    }
    if (pushRegistrationInProgress) return;
    pushRegistrationInProgress = true;
    try {
      if (!pushListenersRegistered) {
        await PushNotifications.addListener("registration", async (token) => {
          devicePushToken = String(token?.value || "");
          pendingPushToken = devicePushToken;
          pushTokenSyncedForUserId = "";
          console.log("[FCM] Qurilma tokeni olindi.");
          await syncPendingPushToken();
        });
        await PushNotifications.addListener("registrationError", (error) => {
          pushNotificationsInitialized = false;
          console.error("[FCM] Registration xatosi:", error);
        });
        await PushNotifications.addListener("pushNotificationReceived", (notification) => {
          const data = notification?.data || {};
          console.log("[FCM] Ilova ochiq paytda push keldi:", data.type || "notification");
        });
        await PushNotifications.addListener("pushNotificationActionPerformed", async (action) => {
          const data = action?.notification?.data || {};
          const senderId = String(data.senderId || "");
          console.log("[FCM] Push bosildi:", data.type || "notification");
          if (!senderId) return;
          if (!getUser(senderId)) {
            await loadUsersFromServer();
            await loadConversationsFromServer();
          }
          if (getUser(senderId)) openChat(senderId);
        });
        pushListenersRegistered = true;
      }
      let permission = await PushNotifications.checkPermissions();
      if (permission.receive === "prompt" || permission.receive === "prompt-with-rationale") {
        permission = await PushNotifications.requestPermissions();
      }
      if (permission.receive !== "granted") {
        pushNotificationsInitialized = false;
        console.warn("[FCM] Bildirishnoma ruxsati berilmagan:", permission.receive);
        return;
      }
      await PushNotifications.createChannel({
        id: "chat_messages_v2",
        name: "Sovchilar xabarlari",
        description: "Yangi xabarlar haqida bildirishnomalar",
        importance: 5,
        sound: "sms",
        vibration: true
      });
      await PushNotifications.register();
      pushNotificationsInitialized = true;
      console.log("[FCM] Qurilmani ro'yxatdan o'tkazish chaqirildi.");
    } catch (error) {
      pushNotificationsInitialized = false;
      console.error("[FCM] Push ishga tushmadi:", error);
    } finally {
      pushRegistrationInProgress = false;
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
    window.dispatchEvent(new Event("muloq-socket-ready"));
    muloqSocket.on("connect", async () => {
      console.log("Muloq Socket.IO ulandi:", muloqSocket.id);
      if (!state.isAuthenticated) return;
      await Promise.all([
        loadUsersFromServer(),
        loadConversationsFromServer(),
        syncPendingPushToken()
      ]);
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
      const targetId = String(data.userId);
      state.presenceByUserId[targetId] = {
        online: Boolean(data.online),
        lastSeen: data.lastSeen || null
      };
      const isCurrentUser = String(state.currentUser?.id || "") === targetId;
      if (isCurrentUser) {
        state.currentUser.online = Boolean(data.online);
        state.currentUser.lastSeen = data.lastSeen || null;
      }
      const user = getUser(targetId);
      if (user) {
        user.online = Boolean(data.online);
        user.lastSeen = data.lastSeen || null;
      }
      if (user && state.users.includes(user)) renderPeople();
      renderChats();
      const selectedUser = getSelectedUser();
      if (isCurrentUser || String(selectedUser?.id) === targetId) {
        renderMessages();
      }
      if (String(selectedUser?.id) === targetId) {
        DOM.chatUserStatus.textContent = data.online ? "Online" : "Offline";
        DOM.chatOnlineIndicator.hidden = !data.online;
        renderProfile(user);
      }
      console.log("[PRESENCE] Holat yangilandi:", user?.name || (isCurrentUser ? "Siz" : targetId), data.online ? "ONLINE" : "OFFLINE");
    });
    muloqSocket.on("presence:snapshot", (statuses) => {
      if (!Array.isArray(statuses)) return;
      statuses.forEach((status) => {
        if (!status?.userId) return;
        state.presenceByUserId[String(status.userId)] = {
          online: Boolean(status.online),
          lastSeen: status.lastSeen || null
        };
        const user = getUser(status.userId);
        if (user) {
          user.online = Boolean(status.online);
          user.lastSeen = status.lastSeen || null;
        }
      });
      renderPeople();
      renderChats();
      const selectedUser = getSelectedUser();
      if (selectedUser) {
        renderProfile(selectedUser);
        renderMessages();
      }
      console.log("[PRESENCE] Dastlabki statuslar olindi:", statuses.length);
    });
    muloqSocket.on("wallet:updated", (data) => {
      const balance = Number(data?.balance);
      if (!Number.isFinite(balance) || balance < 0) return;
      state.walletBalance = balance;
      updateAuthInterface();
      if (diamondPaymentOrder?.status === "paid" && !DOM.diamondPaymentModal.hidden) {
        DOM.diamondSuccessBalance.textContent = `${balance.toLocaleString("uz-UZ")} olmos`;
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
    muloqSocket.on("connect_error", (error) => {
      console.error("SOCKET CONNECT XATOSI:", error.message, error);
    });
    muloqSocket.on("disconnect", (reason) => {
      console.log("Socket uzildi:", reason);
    });
  }
  var APP_CONFIG = {
    apiBaseUrl: window.location.protocol === "capacitor:" || window.location.protocol === "https:" && window.location.hostname === "localhost" ? "https://sovchilaruz.vercel.app" : window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost" ? "http://127.0.0.1:5000" : window.location.origin,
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
      loginVerify: "/api/auth/login/verify",
      loginResend: "/api/auth/login/resend",
      me: "/api/auth/me",
      wallet: "/api/wallet",
      logout: "/api/auth/logout",
      devices: "/api/auth/devices",
      revokeDevice: "/api/auth/devices/",
      revokeOtherDevices: "/api/auth/devices/revoke-others"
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
    walletBalance: 0,
    users: [],
    conversations: [],
    conversationUsers: [],
    presenceByUserId: {},
    unreadUpdatesByConversation: {},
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
  var lastForegroundSyncAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      return;
    }
    if (!state.isAuthenticated) return;
    const now = Date.now();
    if (now - lastForegroundSyncAt < 2500) return;
    lastForegroundSyncAt = now;
    if (!muloqSocket?.connected) {
      initializeSocketConnection();
    } else {
      void Promise.all([
        loadUsersFromServer(),
        loadConversationsFromServer(),
        syncPendingPushToken()
      ]);
    }
  });
  window.addEventListener("pageshow", () => {
    if (state.isAuthenticated && Capacitor.isNativePlatform()) {
      void syncPendingPushToken();
    }
  });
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
    const messageType = message.type || "text";
    const rawImageUrl = message.imageUrl || ((message.id || message._id) && messageType === "image" ? `/api/messages/${message.id || message._id}/image` : null);
    const imageUrl = rawImageUrl ? rawImageUrl.startsWith("http") ? rawImageUrl : `${APP_CONFIG.apiBaseUrl.replace(/\/$/, "")}${rawImageUrl.startsWith("/") ? "" : "/"}${rawImageUrl}` : null;
    return {
      id: String(message.id || message._id || createId("message")),
      conversationId: String(
        message.conversation?.id || message.conversation?._id || message.conversationId || ""
      ),
      senderId: String(senderId),
      receiverId: String(receiverId),
      type: messageType,
      content: messageType === "image" ? imageUrl : messageType === "audio" ? "Ovozli xabar (endi qo\u2018llab-quvvatlanmaydi)" : message.text || message.content || "",
      text: messageType === "image" ? String(message.text || "").trim() : message.text || message.content || "",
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
          if (conversation) conversation.unreadCount = 0;
          state.unreadUpdatesByConversation || (state.unreadUpdatesByConversation = {});
          state.unreadUpdatesByConversation[String(conversation.serverId)] = {
            count: 0,
            updatedAt: Date.now()
          };
          renderChats();
          saveState();
          console.log("O'qilgan xabarlar soni:", readResult.updatedCount ?? 0);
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
      "loginOtpForm",
      "loginOtpCode",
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
      "openLoginButton",
      "openRegisterButton",
      "logoutButton",
      // =========================
      // SIDEBAR
      // =========================
      "myAvatar",
      "myName",
      "diamondBalance",
      "diamondBalanceValue",
      "diamondTopUpButton",
      "diamondPaymentModal",
      "diamondPaymentNotice",
      "diamondPurchaseStep",
      "diamondCheckoutStep",
      "diamondSuccessStep",
      "diamondQuantity",
      "diamondQuantityMinus",
      "diamondQuantityPlus",
      "diamondPricePerUnit",
      "diamondQuantitySummary",
      "diamondTotalAmount",
      "createDiamondOrderButton",
      "diamondOrderStatus",
      "diamondOrderId",
      "diamondOrderQuantity",
      "diamondOrderAmount",
      "diamondOrderCountdown",
      "diamondBankDetails",
      "diamondCardNumber",
      "diamondCardHolder",
      "copyDiamondCardButton",
      "diamondReceiptFile",
      "diamondReceiptLabel",
      "diamondReceiptPreview",
      "submitDiamondReceiptButton",
      "cancelDiamondOrderButton",
      "diamondSuccessQuantity",
      "diamondSuccessBalance",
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
      "deviceManagementModal",
      "closeDeviceManagementModal",
      "openDeleteAccountButton",
      "deleteAccountModal",
      "closeDeleteAccountModal",
      "cancelDeleteAccountButton",
      "deleteAccountForm",
      "deleteAccountPassword",
      "confirmAccountDeletion",
      "confirmDeleteAccountButton",
      "deleteAccountStatus",
      "settingsSupportLink",
      "refreshDevicesButton",
      "revokeOtherDevicesButton",
      "deviceList",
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
      "profileWizardNext",
      "profileWizardBack",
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
    const targetId = String(userId || "");
    const user = state.users.find((item) => String(item.id) === targetId) || (state.conversationUsers || []).find((item) => String(item.id) === targetId);
    const presence = state.presenceByUserId?.[targetId];
    if (user && presence) {
      user.online = Boolean(presence.online);
      user.lastSeen = presence.lastSeen || null;
    }
    return user;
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
      const [result, blockedResult] = await Promise.all([
        apiRequest("/api/users?limit=50"),
        apiRequest("/api/blocked-users")
      ]);
      const users = Array.isArray(result.users) ? result.users : Array.isArray(result.data?.users) ? result.data.users : Array.isArray(result.data) ? result.data : [];
      const serverUsers = users.map(normalizeUserResponse).map((user) => {
        const livePresence = state.presenceByUserId?.[user.id];
        return livePresence ? { ...user, online: Boolean(livePresence.online), lastSeen: livePresence.lastSeen || null } : user;
      }).filter((user) => String(user.id) !== String(state.currentUser.id));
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
      const requestStartedAt = Date.now();
      const result = await apiRequest("/api/conversations");
      const conversations = Array.isArray(result.conversations) ? result.conversations : Array.isArray(result.data?.conversations) ? result.data.conversations : [];
      const participantCache = new Map(
        (state.conversationUsers || []).map((user) => [String(user.id), user])
      );
      state.conversations = conversations.map((item) => {
        const participants = (item.participants || []).filter(Boolean).map((participant) => normalizeUserResponse(participant));
        participants.forEach((participant) => {
          if (!participant.id || participant.id === String(state.currentUser.id)) return;
          const livePresence = state.presenceByUserId?.[participant.id];
          if (livePresence) {
            participant.online = Boolean(livePresence.online);
            participant.lastSeen = livePresence.lastSeen || null;
          }
          const previous = participantCache.get(participant.id);
          participantCache.set(participant.id, previous ? { ...previous, ...participant } : participant);
        });
        return {
          id: String(item.id || item._id),
          serverId: String(item.id || item._id),
          participantIds: participants.map((user) => String(user.id)).filter(Boolean),
          lastMessage: item.lastMessageText || "",
          unreadCount: (() => {
            const serverUnread = Number(item.unreadCount) || 0;
            const socketUpdate = state.unreadUpdatesByConversation?.[String(item.id || item._id)];
            return socketUpdate && socketUpdate.updatedAt >= requestStartedAt ? Number(socketUpdate.count) || 0 : serverUnread;
          })(),
          createdAt: item.lastMessageAt || (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: item.lastMessageAt || (/* @__PURE__ */ new Date()).toISOString()
        };
      });
      state.conversationUsers = Array.from(participantCache.values());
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
    const loginOtpForm = document.getElementById("loginOtpForm");
    if (loginOtpForm) loginOtpForm.hidden = true;
    const forgotForm = document.getElementById("forgotPasswordForm");
    const switchArea = document.querySelector(".auth-switch");
    registerForm.hidden = !isRegister;
    loginForm.hidden = isRegister;
    forgotForm.hidden = true;
    if (switchArea) switchArea.hidden = false;
    DOM.authModalTitle.textContent = isRegister ? "Ro'yxatdan o'tish" : "Hisobga kirish";
    DOM.authModalDescription.textContent = isRegister ? "Sovchilar hisobini yaratish uchun ma'lumotlarni kiriting." : "Sovchilar hisobingizga kirish uchun login va parolni kiriting.";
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
      DOM.myName.textContent = state.currentUser.name || "Mening profilim";
      DOM.myAvatar.src = state.currentUser.avatar || APP_CONFIG.defaultAvatar;
      DOM.myAvatar.alt = state.currentUser.name || "Mening profilim";
    } else {
      DOM.myName.textContent = "Mening profilim";
      DOM.myAvatar.src = APP_CONFIG.defaultAvatar;
      DOM.myAvatar.alt = "Mening profilim";
    }
    if (DOM.diamondBalance) {
      DOM.diamondBalance.hidden = !loggedIn;
    }
    if (DOM.diamondTopUpButton) DOM.diamondTopUpButton.hidden = !loggedIn;
    if (DOM.diamondBalanceValue) {
      DOM.diamondBalanceValue.textContent = Math.max(0, state.walletBalance).toLocaleString("uz-UZ");
    }
  }
  window.chatMeUpdateWalletBalance = function(balance) {
    if (!Number.isFinite(balance) || balance < 0 || !Number.isSafeInteger(balance * 2)) return false;
    state.walletBalance = balance;
    updateAuthInterface();
    return true;
  };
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
        error.message || "Telegram tasdiqlashni boshlashda xatolik.",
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
        await loadWallet();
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
      showNotification("Sovchilar hisobingiz muvaffaqiyatli yaratildi!");
      state.requireProfileCompletion = true;
      initializeSocketConnection();
      initializePushNotifications();
      await loadUsersFromServer();
      await openMyProfileEditor();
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
  var pendingLoginChallengeToken = "";
  async function completeLoginAfterAuthentication() {
    await restoreSession();
    if (!state.isAuthenticated) {
      throw new Error("Sessiyani tiklab bo'lmadi. Qayta urinib ko'ring.");
    }
    pendingLoginChallengeToken = "";
    updateAuthInterface();
    closeAuthModal();
    DOM.loginForm?.reset();
    DOM.loginOtpForm?.reset();
    showNotification("Hisobingizga muvaffaqiyatli kirdingiz!");
    initializeSocketConnection();
    initializePushNotifications();
    await loadUsersFromServer();
  }
  function showLoginOtpForm(challengeToken) {
    if (!challengeToken) {
      throw new Error("Tasdiqlash so'rovi tokeni topilmadi.");
    }
    if (!DOM.loginOtpForm || !DOM.loginForm) {
      throw new Error("Tasdiqlash oynasi HTML'da topilmadi.");
    }
    pendingLoginChallengeToken = challengeToken;
    DOM.loginForm.hidden = true;
    DOM.loginOtpForm.hidden = false;
    const switchArea = document.querySelector(".auth-switch");
    if (switchArea) switchArea.hidden = true;
    DOM.authModalTitle.textContent = "Qurilmani tasdiqlash";
    DOM.authModalDescription.textContent = "Telegram orqali yuborilgan 6 xonali kodni kiriting.";
    if (DOM.loginOtpCode) {
      DOM.loginOtpCode.value = "";
      DOM.loginOtpCode.focus();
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
      const result = await apiRequest(APP_CONFIG.endpoints.login, {
        method: "POST",
        body: { username, password }
      });
      if (result.requiresVerification) {
        showLoginOtpForm(result.challengeToken);
        showNotification(
          "Telegram hisobingizga tasdiqlash kodi yuborildi."
        );
        return;
      }
      await completeLoginAfterAuthentication();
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
  async function handleLoginOtpVerification(event) {
    event.preventDefault();
    const code = String(DOM.loginOtpCode?.value || "").trim();
    if (!pendingLoginChallengeToken) {
      showNotification("Qayta login qilishingiz kerak.", "error");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      showNotification("6 xonali kodni to'g'ri kiriting.", "error");
      return;
    }
    const button = document.getElementById("loginOtpVerifyButton");
    setButtonLoading(button, true, "Tekshirilmoqda...");
    try {
      await apiRequest(APP_CONFIG.endpoints.loginVerify, {
        method: "POST",
        body: {
          challengeToken: pendingLoginChallengeToken,
          code
        }
      });
      await completeLoginAfterAuthentication();
    } catch (error) {
      console.error("Login OTP error:", error);
      showNotification(
        error.message || "Tasdiqlash kodi noto'g'ri.",
        "error"
      );
    } finally {
      setButtonLoading(button, false);
    }
  }
  async function handleLoginOtpResend() {
    if (!pendingLoginChallengeToken) {
      showNotification("Qayta login qilishingiz kerak.", "error");
      return;
    }
    const button = document.getElementById("loginOtpResendButton");
    setButtonLoading(button, true, "Yuborilmoqda...");
    try {
      const result = await apiRequest(APP_CONFIG.endpoints.loginResend, {
        method: "POST",
        body: {
          challengeToken: pendingLoginChallengeToken
        }
      });
      if (DOM.loginOtpCode) DOM.loginOtpCode.value = "";
      showNotification(
        result.message || "Yangi kod Telegram hisobingizga yuborildi."
      );
    } catch (error) {
      console.error("OTP resend error:", error);
      showNotification(
        error.message || "Kodni qayta yuborib bo'lmadi.",
        "error"
      );
    } finally {
      setButtonLoading(button, false);
    }
  }
  function returnToLoginForm() {
    pendingLoginChallengeToken = "";
    if (DOM.loginOtpForm) {
      DOM.loginOtpForm.hidden = true;
      DOM.loginOtpForm.reset();
    }
    DOM.loginForm.hidden = false;
    const switchArea = document.querySelector(".auth-switch");
    if (switchArea) switchArea.hidden = false;
    DOM.authModalTitle.textContent = "Hisobga kirish";
    DOM.authModalDescription.textContent = "Sovchilar hisobingizga kirish uchun login va parolni kiriting.";
  }
  var diamondPaymentConfig = null;
  var diamondPaymentOrder = null;
  var diamondPaymentServerOffset = 0;
  var diamondPaymentCountdownTimer = null;
  var diamondPaymentPollTimer = null;
  var diamondPaymentPollCount = 0;
  var diamondReceiptPreviewUrl = null;
  var diamondReceiptSelectedFile = null;
  var diamondPaymentLifecycleBound = false;
  function formatUzs(amount) {
    return `${Math.max(0, Math.round(Number(amount) || 0)).toLocaleString("uz-UZ")} so\u2018m`;
  }
  function paymentOrderStorageKey() {
    return `diamond-payment-order:${String(state.currentUser?.id || "")}`;
  }
  function rememberDiamondPaymentOrder(order) {
    diamondPaymentOrder = order || null;
    if (!state.currentUser?.id || !order?.orderId) return;
    try {
      localStorage.setItem(paymentOrderStorageKey(), order.orderId);
    } catch (_) {
    }
  }
  function removeRememberedDiamondOrder() {
    try {
      localStorage.removeItem(paymentOrderStorageKey());
    } catch (_) {
    }
  }
  function setDiamondPaymentNotice(message, type = "info") {
    if (!DOM.diamondPaymentNotice) return;
    DOM.diamondPaymentNotice.textContent = message || "";
    DOM.diamondPaymentNotice.hidden = !message;
    DOM.diamondPaymentNotice.classList.toggle("is-error", type === "error");
    DOM.diamondPaymentNotice.classList.toggle("is-success", type === "success");
  }
  function updateDiamondPriceSummary() {
    const quantity = Number(DOM.diamondQuantity?.value);
    const price = Number(diamondPaymentConfig?.pricePerDiamond) || 200;
    const min = Number(diamondPaymentConfig?.minDiamonds) || 5;
    const max = Number(diamondPaymentConfig?.maxDiamonds) || 1e5;
    if (DOM.diamondQuantity) {
      DOM.diamondQuantity.min = String(min);
      DOM.diamondQuantity.max = String(max);
    }
    if (DOM.diamondPricePerUnit) DOM.diamondPricePerUnit.textContent = formatUzs(price);
    if (!Number.isSafeInteger(quantity) || quantity < min || quantity > max) {
      if (DOM.diamondQuantitySummary) DOM.diamondQuantitySummary.textContent = `${min} olmosdan boshlab`;
      if (DOM.diamondTotalAmount) DOM.diamondTotalAmount.textContent = "\u2014";
      if (DOM.createDiamondOrderButton) DOM.createDiamondOrderButton.disabled = true;
      return;
    }
    if (DOM.diamondQuantitySummary) DOM.diamondQuantitySummary.textContent = `${quantity.toLocaleString("uz-UZ")} olmos`;
    if (DOM.diamondTotalAmount) DOM.diamondTotalAmount.textContent = formatUzs(quantity * price);
    if (DOM.createDiamondOrderButton) DOM.createDiamondOrderButton.disabled = false;
  }
  function clearDiamondReceiptPreview() {
    diamondReceiptSelectedFile = null;
    if (diamondReceiptPreviewUrl) URL.revokeObjectURL(diamondReceiptPreviewUrl);
    diamondReceiptPreviewUrl = null;
    if (DOM.diamondReceiptPreview) {
      DOM.diamondReceiptPreview.removeAttribute("src");
      DOM.diamondReceiptPreview.hidden = true;
    }
    if (DOM.diamondReceiptFile) DOM.diamondReceiptFile.value = "";
    if (DOM.diamondReceiptLabel) DOM.diamondReceiptLabel.textContent = "To\u2018lov chekini tanlang (JPG yoki PNG, 4 MB gacha)";
    if (DOM.submitDiamondReceiptButton) DOM.submitDiamondReceiptButton.disabled = true;
  }
  function stopDiamondPaymentTimers() {
    if (diamondPaymentCountdownTimer) clearInterval(diamondPaymentCountdownTimer);
    if (diamondPaymentPollTimer) clearTimeout(diamondPaymentPollTimer);
    diamondPaymentCountdownTimer = null;
    diamondPaymentPollTimer = null;
    diamondPaymentPollCount = 0;
  }
  function updateDiamondCountdown() {
    if (!diamondPaymentOrder?.expiresAt || !DOM.diamondOrderCountdown) return;
    const expiresAt = new Date(diamondPaymentOrder.expiresAt).getTime();
    const remainingSeconds = Math.max(0, Math.ceil((expiresAt - (Date.now() + diamondPaymentServerOffset)) / 1e3));
    DOM.diamondOrderCountdown.textContent = `${String(Math.floor(remainingSeconds / 60)).padStart(2, "0")}:${String(remainingSeconds % 60).padStart(2, "0")}`;
    if (remainingSeconds === 0 && diamondPaymentOrder.status === "awaiting_payment") {
      DOM.diamondOrderStatus.textContent = "Buyurtma muddati tugadi. Chek yuborish endi mumkin emas.";
      if (DOM.submitDiamondReceiptButton) DOM.submitDiamondReceiptButton.disabled = true;
    }
  }
  function paymentStatusLabel(order) {
    const messages = {
      awaiting_payment: "To\u2018lov kutilmoqda. HamyonAPI to\u2018lovni avtomatik tasdiqlaydi.",
      receipt_uploaded: "Chek saqlandi. OCR qo\u2018shimcha ma\u2019lumotni o\u2018qiydi. HamyonAPI tasdig\u2018i kutilmoqda.",
      processing: "Chek OCR orqali o\u2018qilmoqda. To\u2018lov HamyonAPI orqali tekshiriladi.",
      pending_verification: "HamyonAPI to\u2018lov tasdig\u2018i kutilmoqda.",
      verified: "To\u2018lov tasdiqlandi. Olmos balansi yangilanmoqda.",
      paid: "To\u2018lov HamyonAPI tomonidan tasdiqlandi!",
      rejected: "Chek OCR tekshiruvida muammo aniqlandi. To\u2018lov holatini HamyonAPI belgilaydi.",
      cancelled: "Buyurtma bekor qilindi.",
      expired: "Buyurtma muddati tugadi. Yangi buyurtma yarating."
    };
    return messages[order?.status] || "Buyurtma holati tekshirilmoqda.";
  }
  function showDiamondPurchaseStep() {
    stopDiamondPaymentTimers();
    diamondPaymentOrder = null;
    clearDiamondReceiptPreview();
    DOM.diamondPurchaseStep.hidden = false;
    DOM.diamondCheckoutStep.hidden = true;
    DOM.diamondSuccessStep.hidden = true;
    setDiamondPaymentNotice("");
  }
  function renderDiamondPaymentOrder(order, serverNow = /* @__PURE__ */ new Date(), { successBalance = null } = {}) {
    if (!order) return;
    rememberDiamondPaymentOrder(order);
    diamondPaymentServerOffset = new Date(serverNow).getTime() - Date.now();
    DOM.diamondPurchaseStep.hidden = true;
    DOM.diamondCheckoutStep.hidden = true;
    DOM.diamondSuccessStep.hidden = order.status !== "paid";
    if (order.status === "paid") {
      stopDiamondPaymentTimers();
      clearDiamondReceiptPreview();
      DOM.diamondSuccessQuantity.textContent = `${Number(order.diamonds).toLocaleString("uz-UZ")} olmos`;
      DOM.diamondSuccessBalance.textContent = formatUzs(successBalance ?? state.walletBalance).replace("so\u2018m", "olmos");
      return;
    }
    DOM.diamondCheckoutStep.hidden = false;
    DOM.diamondOrderId.textContent = order.orderId;
    DOM.diamondOrderQuantity.textContent = `${Number(order.diamonds).toLocaleString("uz-UZ")} olmos`;
    DOM.diamondOrderAmount.textContent = formatUzs(order.requiredAmount);
    DOM.diamondOrderStatus.textContent = paymentStatusLabel(order);
    const activePaymentStatuses = [
      "awaiting_payment",
      "receipt_uploaded",
      "processing",
      "pending_verification",
      "verified"
    ];
    DOM.diamondBankDetails.hidden = order.status !== "awaiting_payment";
    const canUploadReceipt = order.status === "awaiting_payment" && !order.hasReceipt && Boolean(diamondPaymentConfig?.receiptUploadAvailable);
    const receiptPicker = document.querySelector(".diamond-receipt-picker");
    if (receiptPicker) receiptPicker.hidden = !canUploadReceipt;
    DOM.submitDiamondReceiptButton.hidden = order.status !== "awaiting_payment";
    DOM.submitDiamondReceiptButton.disabled = false;
    DOM.submitDiamondReceiptButton.textContent = diamondReceiptSelectedFile && canUploadReceipt ? "Chekni yuborish" : "To\u2018ladim \u2014 holatni tekshirish";
    DOM.cancelDiamondOrderButton.hidden = !["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"].includes(order.status);
    DOM.diamondOrderCountdown.parentElement.hidden = !activePaymentStatuses.includes(order.status);
    DOM.diamondCardNumber.textContent = order.providerCard ? String(order.providerCard).replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim() : "";
    DOM.diamondCardHolder.textContent = "HamyonAPI";
    updateDiamondCountdown();
    if (!diamondPaymentCountdownTimer && activePaymentStatuses.includes(order.status)) {
      diamondPaymentCountdownTimer = setInterval(updateDiamondCountdown, 1e3);
    }
    if (activePaymentStatuses.includes(order.status)) {
      startDiamondOrderPolling();
    } else if (diamondPaymentPollTimer || diamondPaymentCountdownTimer) {
      stopDiamondPaymentTimers();
    }
  }
  async function fetchDiamondPaymentOrder(orderId) {
    const result = await apiRequest(`/api/diamond-payments/orders/${encodeURIComponent(orderId)}`);
    return result;
  }
  async function syncDiamondPaymentOrder({ openIfActive = false } = {}) {
    if (!state.isAuthenticated || !state.currentUser || Capacitor.isNativePlatform()) return null;
    try {
      const activeResult = await apiRequest("/api/diamond-payments/active");
      if (activeResult.order) {
        if (openIfActive) DOM.diamondPaymentModal.hidden = false;
        renderDiamondPaymentOrder(activeResult.order, activeResult.serverNow);
        return activeResult.order;
      }
      let rememberedOrderId = "";
      try {
        rememberedOrderId = localStorage.getItem(paymentOrderStorageKey()) || "";
      } catch (_) {
      }
      if (rememberedOrderId) {
        try {
          const previous = await fetchDiamondPaymentOrder(rememberedOrderId);
          const order = previous.order;
          if (order?.status === "paid") {
            if (openIfActive) DOM.diamondPaymentModal.hidden = false;
            renderDiamondPaymentOrder(order, previous.serverNow);
            await loadWallet();
            DOM.diamondSuccessBalance.textContent = `${Number(state.walletBalance).toLocaleString("uz-UZ")} olmos`;
            return order;
          }
          if (["awaiting_payment", "receipt_uploaded", "processing", "pending_verification", "verified"].includes(order?.status)) {
            if (openIfActive) DOM.diamondPaymentModal.hidden = false;
            renderDiamondPaymentOrder(order, previous.serverNow);
            return order;
          }
          if (["cancelled", "expired", "rejected"].includes(order?.status)) removeRememberedDiamondOrder();
        } catch (error) {
          if (error.status === 404) removeRememberedDiamondOrder();
          else console.warn("Oldingi olmos buyurtmasi tiklanmadi:", error.message);
        }
      }
      return null;
    } catch (error) {
      console.warn("Faol olmos buyurtmasi olinmadi:", error.message);
      return null;
    }
  }
  async function restoreDiamondPaymentOrder({ open = true } = {}) {
    if (!state.isAuthenticated || Capacitor.isNativePlatform()) return;
    await syncDiamondPaymentOrder({ openIfActive: open });
  }
  async function openDiamondPaymentModal() {
    if (!state.isAuthenticated) {
      openAuthModal("login");
      return;
    }
    DOM.diamondPaymentModal.hidden = false;
    setDiamondPaymentNotice("To\u2018lov sozlamalari va faol buyurtma tekshirilmoqda\u2026");
    if (Capacitor.isNativePlatform()) {
      DOM.diamondPurchaseStep.hidden = true;
      DOM.diamondCheckoutStep.hidden = true;
      DOM.diamondSuccessStep.hidden = true;
      setDiamondPaymentNotice("Android ilovasida raqamli olmoslar Google Play Billing orqali sotilishi kerak. Play Billing mahsulotlari va server tekshiruvi sozlanmaguncha xarid vaqtincha mavjud emas.");
      return;
    }
    try {
      const [config, active] = await Promise.all([
        apiRequest("/api/diamond-payments/config"),
        apiRequest("/api/diamond-payments/active")
      ]);
      diamondPaymentConfig = config;
      DOM.diamondQuantity.min = String(config.minDiamonds || 5);
      DOM.diamondQuantity.max = String(config.maxDiamonds || 1e5);
      DOM.diamondQuantity.value = String(Math.max(Number(DOM.diamondQuantity.value) || 5, Number(config.minDiamonds) || 5));
      updateDiamondPriceSummary();
      setDiamondPaymentNotice("");
      if (active.order) {
        renderDiamondPaymentOrder(active.order, active.serverNow);
      } else {
        const restored = await syncDiamondPaymentOrder();
        if (!restored) {
          showDiamondPurchaseStep();
          if (!config.enabled) {
            setDiamondPaymentNotice("HamyonAPI sozlanmagan. Serverda HAMYON_SHOP_ID va HAMYON_SHOP_KEY qiymatlarini tekshiring.", "error");
            DOM.createDiamondOrderButton.disabled = true;
          }
        }
      }
    } catch (error) {
      setDiamondPaymentNotice(error.message || "To\u2018lov ma\u2019lumotlarini olishda xatolik.", "error");
    }
  }
  async function createDiamondOrder() {
    const diamonds = Number(DOM.diamondQuantity.value);
    if (!diamondPaymentConfig?.enabled) {
      setDiamondPaymentNotice("To\u2018lov tizimi hozircha sozlanmagan.", "error");
      return;
    }
    if (!Number.isSafeInteger(diamonds) || diamonds < diamondPaymentConfig.minDiamonds || diamonds > diamondPaymentConfig.maxDiamonds) {
      setDiamondPaymentNotice(`Kamida ${diamondPaymentConfig.minDiamonds} olmos kiriting.`, "error");
      return;
    }
    DOM.createDiamondOrderButton.disabled = true;
    DOM.createDiamondOrderButton.textContent = "Buyurtma yaratilmoqda\u2026";
    try {
      const result = await apiRequest("/api/diamond-payments/orders", { method: "POST", body: { diamonds } });
      renderDiamondPaymentOrder(result.order, result.serverNow);
    } catch (error) {
      setDiamondPaymentNotice(error.message || "Buyurtma yaratilmadi.", "error");
    } finally {
      DOM.createDiamondOrderButton.textContent = "Sotib olish";
      updateDiamondPriceSummary();
    }
  }
  function startDiamondOrderPolling() {
    if (diamondPaymentPollTimer || !diamondPaymentOrder?.orderId) return;
    diamondPaymentPollCount = 0;
    const poll = async () => {
      diamondPaymentPollTimer = -1;
      if (!diamondPaymentOrder?.orderId || DOM.diamondPaymentModal.hidden || diamondPaymentPollCount >= 120) {
        stopDiamondPaymentTimers();
        return;
      }
      diamondPaymentPollCount += 1;
      try {
        const result = await fetchDiamondPaymentOrder(diamondPaymentOrder.orderId);
        renderDiamondPaymentOrder(result.order, result.serverNow);
        if (result.order.status === "paid") {
          await loadWallet();
          DOM.diamondSuccessBalance.textContent = `${Number(state.walletBalance).toLocaleString("uz-UZ")} olmos`;
          stopDiamondPaymentTimers();
          return;
        }
        if (["cancelled", "expired", "rejected"].includes(result.order.status)) {
          stopDiamondPaymentTimers();
          return;
        }
      } catch (error) {
        console.warn("Olmos buyurtmasi tekshiruvi:", error.message);
      }
      diamondPaymentPollTimer = setTimeout(poll, 3e3);
    };
    diamondPaymentPollTimer = setTimeout(poll, 2500);
  }
  async function uploadDiamondReceipt() {
    if (!diamondPaymentOrder?.orderId) return;
    if (!diamondReceiptSelectedFile) {
      DOM.submitDiamondReceiptButton.disabled = true;
      DOM.submitDiamondReceiptButton.textContent = "Tekshirilmoqda\u2026";
      try {
        const result = await fetchDiamondPaymentOrder(diamondPaymentOrder.orderId);
        renderDiamondPaymentOrder(result.order, result.serverNow);
        if (result.order.status === "paid") {
          await loadWallet();
          DOM.diamondSuccessBalance.textContent = `${Number(state.walletBalance).toLocaleString("uz-UZ")} olmos`;
          setDiamondPaymentNotice(
            "HamyonAPI to\u2018lovni tasdiqladi. Olmoslar balansingizga qo\u2018shildi.",
            "success"
          );
        } else {
          setDiamondPaymentNotice(
            "HamyonAPI hali to\u2018lovni tasdiqlamadi. Tasdiq kelishi bilan balans avtomatik yangilanadi."
          );
          startDiamondOrderPolling();
        }
      } catch (error) {
        setDiamondPaymentNotice(error.message || "To\u2018lov holatini tekshirib bo\u2018lmadi.", "error");
      } finally {
        if (diamondPaymentOrder?.status === "awaiting_payment") {
          DOM.submitDiamondReceiptButton.disabled = false;
          DOM.submitDiamondReceiptButton.textContent = "To\u2018ladim \u2014 holatni tekshirish";
        }
      }
      return;
    }
    if (!diamondPaymentConfig?.receiptUploadAvailable) {
      setDiamondPaymentNotice("Chek saqlash xizmati sozlanmagan. To\u2018lov HamyonAPI orqali avtomatik tekshiriladi.");
      return;
    }
    DOM.submitDiamondReceiptButton.disabled = true;
    DOM.submitDiamondReceiptButton.textContent = "Chek yuborilmoqda\u2026";
    setDiamondPaymentNotice("Chek saqlanmoqda. To\u2018lovning haqiqiy tasdig\u2018ini HamyonAPI beradi.");
    try {
      const form = new FormData();
      form.append("receipt", diamondReceiptSelectedFile, diamondReceiptSelectedFile.name);
      const result = await apiRequest(
        `/api/diamond-payments/orders/${encodeURIComponent(diamondPaymentOrder.orderId)}/receipt`,
        { method: "POST", body: form }
      );
      clearDiamondReceiptPreview();
      setDiamondPaymentNotice(
        "Chek yuborildi. HamyonAPI to\u2018lov tasdiqlandi. Balans yangilanmoqda.",
        "success"
      );
      renderDiamondPaymentOrder(result.order, result.serverNow);
    } catch (error) {
      setDiamondPaymentNotice(error.message || "Chek yuborilmadi.", "error");
      DOM.submitDiamondReceiptButton.disabled = false;
    } finally {
      DOM.submitDiamondReceiptButton.textContent = "To\u2018ladim \u2014 holatni tekshirish";
    }
  }
  async function cancelDiamondOrder() {
    if (!diamondPaymentOrder?.orderId) return;
    if (!window.confirm("Buyurtmani bekor qilasizmi? Agar to\u2018lov amalga oshgan bo\u2018lsa, olmoslar balansga qo\u2018shiladi.")) return;
    DOM.cancelDiamondOrderButton.disabled = true;
    try {
      const result = await apiRequest(
        `/api/diamond-payments/orders/${encodeURIComponent(diamondPaymentOrder.orderId)}/cancel`,
        { method: "POST", body: {} }
      );
      diamondPaymentOrder = result.order;
      if (result.paid || result.order?.status === "paid") {
        removeRememberedDiamondOrder();
        stopDiamondPaymentTimers();
        renderDiamondPaymentOrder(result.order, result.serverNow);
        await loadWallet();
        DOM.diamondSuccessBalance.textContent = `${Number(state.walletBalance).toLocaleString("uz-UZ")} olmos`;
        setDiamondPaymentNotice(
          "HamyonAPI to\u2018lov amalga oshganini tasdiqladi. Olmoslar balansingizga qo\u2018shildi.",
          "success"
        );
        return;
      }
      if (result.order?.status === "cancelled") {
        stopDiamondPaymentTimers();
        removeRememberedDiamondOrder();
        showDiamondPurchaseStep();
        setDiamondPaymentNotice(
          "Buyurtma HamyonAPI tomonidan bekor qilindi.",
          "success"
        );
        return;
      }
      renderDiamondPaymentOrder(result.order, result.serverNow);
      setDiamondPaymentNotice("Buyurtma holati yangilandi.");
    } catch (error) {
      setDiamondPaymentNotice(
        error.message || "Buyurtmani bekor qilib bo\u2018lmadi.",
        "error"
      );
      try {
        const latest = await fetchDiamondPaymentOrder(diamondPaymentOrder.orderId);
        diamondPaymentOrder = latest.order;
        renderDiamondPaymentOrder(latest.order, latest.serverNow);
        if (latest.order?.status === "paid") {
          await loadWallet();
          DOM.diamondSuccessBalance.textContent = `${Number(state.walletBalance).toLocaleString("uz-UZ")} olmos`;
        }
      } catch (refreshError) {
        console.warn("Buyurtma holatini qayta tekshirish:", refreshError.message);
      }
    } finally {
      DOM.cancelDiamondOrderButton.disabled = false;
    }
  }
  function bindDiamondPaymentLifecycle() {
    if (diamondPaymentLifecycleBound) return;
    diamondPaymentLifecycleBound = true;
    const refreshIfActive = () => {
      if (document.visibilityState === "visible" && state.isAuthenticated && !Capacitor.isNativePlatform()) {
        void syncDiamondPaymentOrder({ openIfActive: !DOM.diamondPaymentModal.hidden });
      }
    };
    document.addEventListener("visibilitychange", refreshIfActive);
    window.addEventListener("pageshow", refreshIfActive);
    window.addEventListener("focus", refreshIfActive);
    window.addEventListener("online", refreshIfActive);
    if (Capacitor.isNativePlatform()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (isActive && state.isAuthenticated) void loadWallet();
      }).catch((error) => console.warn("Capacitor app lifecycle listener:", error.message));
    }
  }
  function closeDiamondPaymentModal() {
    if (DOM.diamondPaymentModal) DOM.diamondPaymentModal.hidden = true;
    stopDiamondPaymentTimers();
    clearDiamondReceiptPreview();
  }
  async function loadWallet() {
    if (!state.isAuthenticated || !state.currentUser) {
      state.walletBalance = 0;
      updateAuthInterface();
      return 0;
    }
    try {
      const result = await apiRequest(APP_CONFIG.endpoints.wallet);
      const balance = result?.wallet?.balance;
      const scaledBalance = Math.round(balance * 10);
      if (!Number.isFinite(balance) || balance < 0 || !Number.isSafeInteger(scaledBalance) || Math.abs(balance * 10 - scaledBalance) > 1e-8) {
        throw new Error("Wallet balansi noto'g'ri formatda");
      }
      state.walletBalance = balance;
      updateAuthInterface();
      return balance;
    } catch (error) {
      console.warn("Wallet yuklash xatosi:", error.message);
      return state.walletBalance;
    }
  }
  async function restoreSession() {
    try {
      const result = await apiRequest(APP_CONFIG.endpoints.me);
      state.currentUser = normalizeUserResponse(result);
      state.isAuthenticated = true;
      await loadWallet();
      bindDiamondPaymentLifecycle();
      await restoreDiamondPaymentOrder({ open: true });
      updateAuthInterface();
      return state.currentUser;
    } catch (error) {
      if (error.status !== 401 && error.status !== 403) {
        console.warn("Session tekshiruvi:", error.message);
      }
      state.currentUser = null;
      state.isAuthenticated = false;
      state.walletBalance = 0;
      pushNotificationsInitialized = false;
      pushTokenSyncedForUserId = "";
      pendingPushToken = devicePushToken;
      updateAuthInterface();
      return null;
    }
  }
  async function handleLogout() {
    try {
      if (devicePushToken) {
        await apiRequest("/api/push-token", {
          method: "DELETE",
          body: { token: devicePushToken }
        });
      }
    } catch (error) {
      console.warn("[FCM] Qurilma tokenini eski hisobdan olib tashlash xatosi:", error.message);
    }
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
    state.walletBalance = 0;
    state.isAuthenticated = false;
    state.selectedUserId = null;
    state.users = [];
    state.conversationUsers = [];
    state.conversations = [];
    state.presenceByUserId = {};
    state.unreadUpdatesByConversation = {};
    pushNotificationsInitialized = false;
    pushTokenSyncedForUserId = "";
    pendingPushToken = devicePushToken;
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
  function getMessagePreview(message) {
    if (!message) return "";
    if (message.type === "image") return "\u{1F4F7} Rasm yuborildi";
    if (message.type === "audio") return "Ovozli xabar (endi qo\u2018llab-quvvatlanmaydi)";
    return message.content || message.text || "Xabar yuborildi";
  }
  function updateConversation(userId) {
    const conversation = getConversation(userId);
    if (!conversation) return;
    const lastMessage = getLastMessage(userId);
    conversation.lastMessage = getMessagePreview(lastMessage);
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
        preview = getMessagePreview(lastMessage);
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
  function isProfileComplete(user) {
    const age = Number(user?.age);
    return Boolean(
      user && Number.isInteger(age) && age >= 1 && age <= 100 && ["male", "female", "other"].includes(user.gender) && String(user.region || "").trim() && String(user.district || "").trim() && ["single", "divorced"].includes(user.maritalStatus) && (user.maritalStatus !== "divorced" || ["none", "1", "2", "3", "4", "5+"].includes(user.childrenCount)) && Boolean(user.hasAvatar)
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
    DOM.welcomeScreen.hidden = true;
    DOM.chatHeader.hidden = false;
    DOM.messagesContainer.hidden = false;
    DOM.messageComposer.hidden = false;
    DOM.chatUserName.textContent = `${user.name}, ${user.age}`;
    DOM.chatUserAvatar.src = user.avatar || APP_CONFIG.defaultAvatar;
    DOM.chatUserAvatar.alt = user.name;
    DOM.chatUserStatus.textContent = user.online ? "Online" : "Offline";
    DOM.chatOnlineIndicator.hidden = !user.online;
    DOM.profileEmptyState.hidden = true;
    DOM.profileContent.hidden = false;
    renderMessages();
    renderProfile(user);
    renderPeople();
    renderChats();
    if (window.innerWidth <= 650) {
      document.querySelector(".app-container")?.classList.add("mobile-chat-open");
    }
    saveState();
    if (state.isAuthenticated) {
      if (!muloqSocket?.connected) initializeSocketConnection();
      void loadServerMessages(userId);
    }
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
      const avatarUrl = outgoing ? state.currentUser?.avatar || APP_CONFIG.defaultAvatar : user.avatar || APP_CONFIG.defaultAvatar;
      const avatarOnline = outgoing ? Boolean(state.currentUser?.online) : Boolean(user.online);
      const messageAvatar = '<span class="message-avatar-wrap' + (avatarOnline ? " is-online" : "") + '"><img class="message-avatar" src="' + escapeHTML(avatarUrl) + '" alt="' + escapeHTML(outgoing ? "Siz" : user.name) + '" loading="lazy"><i aria-hidden="true"></i></span>';
      return `
            ${dateDivider}

            <div
                class="message-row
                ${outgoing ? "outgoing" : "incoming"}
                ${message.type === "video-call" ? "video-call-row" : ""}
                ${isSelected ? "message-selected" : ""}"
                data-message-id="${escapeHTML(message.id)}"
            >
                ${outgoing ? "" : messageAvatar}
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
                ${outgoing ? messageAvatar : ""}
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
        conversation.lastMessage = getMessagePreview(message);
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
      if (isIncoming && !alreadyExists) {
        const authoritativeUnread = Number(rawMessage.unreadCount);
        const nextUnread = Number.isFinite(authoritativeUnread) ? authoritativeUnread : (Number(conversation?.unreadCount) || 0) + (isActiveChat ? 0 : 1);
        state.unreadUpdatesByConversation || (state.unreadUpdatesByConversation = {});
        state.unreadUpdatesByConversation[String(message.conversationId)] = {
          count: nextUnread,
          updatedAt: Date.now()
        };
        if (conversation) {
          conversation.unreadCount = nextUnread;
        } else {
          void loadConversationsFromServer();
        }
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
            if (conversation) conversation.unreadCount = 0;
            state.unreadUpdatesByConversation || (state.unreadUpdatesByConversation = {});
            state.unreadUpdatesByConversation[String(message.conversationId)] = {
              count: 0,
              updatedAt: Date.now()
            };
            renderChats();
            saveState();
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
        "Kelgan xabarni ko'rsatishda xatolik:",
        error
      );
    }
  }
  var filterDefaultsInitialized = false;
  function openFilterModal() {
    if (!filterDefaultsInitialized) {
      const user = state.currentUser;
      if (user?.gender === "male") DOM.filterGender.value = "female";
      else if (user?.gender === "female") DOM.filterGender.value = "male";
      if (user?.region) {
        DOM.filterRegion.value = user.region;
        updateDistrictOptions();
        if (user.district) DOM.filterDistrict.value = user.district;
      }
      filterDefaultsInitialized = true;
    }
    const minSlider = document.getElementById("filterAgeMinSlider");
    const maxSlider = document.getElementById("filterAgeMaxSlider");
    minSlider.value = state.filters.ageMin || 1;
    maxSlider.value = state.filters.ageMax || 100;
    DOM.filterAgeMin.value = state.filters.ageMin || "";
    DOM.filterAgeMax.value = state.filters.ageMax || "";
    syncFilterAgeRange(false);
    syncFilterChoiceCards();
    DOM.filterModal.hidden = false;
  }
  function syncFilterAgeRange(updateValues = true, changed = "") {
    const minSlider = document.getElementById("filterAgeMinSlider");
    const maxSlider = document.getElementById("filterAgeMaxSlider");
    if (Number(minSlider.value) > Number(maxSlider.value)) {
      if (changed === "min") maxSlider.value = minSlider.value;
      else minSlider.value = maxSlider.value;
    }
    document.getElementById("filterAgeMinValue").textContent = minSlider.value;
    document.getElementById("filterAgeMaxValue").textContent = maxSlider.value;
    if (updateValues) {
      DOM.filterAgeMin.value = minSlider.value;
      DOM.filterAgeMax.value = maxSlider.value;
    }
  }
  function syncFilterChoiceCards() {
    document.querySelectorAll("[data-filter-gender]").forEach((card) => {
      const selected = card.dataset.filterGender === DOM.filterGender.value;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
    document.querySelectorAll("[data-filter-intention]").forEach((card) => {
      const selected = card.dataset.filterIntention === DOM.filterIntention.value;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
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
      language: ""
    };
    if (nextFilters.ageMin && Number(nextFilters.ageMin) < 1) {
      showNotification("Yosh 1 dan boshlanadi.", "error");
      return;
    }
    if (nextFilters.ageMax && Number(nextFilters.ageMax) < 1) {
      showNotification("Yosh 1 dan boshlanadi.", "error");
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
    DOM.filterAgeMin.value = "";
    DOM.filterAgeMax.value = "";
    document.getElementById("filterAgeMinSlider").value = 1;
    document.getElementById("filterAgeMaxSlider").value = 100;
    syncFilterAgeRange(false);
    updateDistrictOptions();
    syncFilterChoiceCards();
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
    DOM.forgotPasswordForm?.addEventListener("submit", handlePasswordReset);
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
    DOM.loginOtpForm?.addEventListener("submit", handleLoginOtpVerification);
    document.getElementById("loginOtpResendButton")?.addEventListener("click", handleLoginOtpResend);
    document.getElementById("loginOtpBackButton")?.addEventListener("click", returnToLoginForm);
    DOM.loginOtpCode?.addEventListener("input", () => {
      DOM.loginOtpCode.value = DOM.loginOtpCode.value.replace(/\D/g, "").slice(0, 6);
    });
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
  function closeDeviceManagement() {
    if (DOM.deviceManagementModal) {
      DOM.deviceManagementModal.hidden = true;
    }
  }
  async function openDeviceManagement() {
    if (!state.isAuthenticated) {
      showNotification("Qurilmalarni ko'rish uchun hisobga kiring.", "error");
      return;
    }
    DOM.deviceManagementModal.hidden = false;
    void loadComplianceContact();
    await loadDevices();
  }
  async function loadComplianceContact() {
    try {
      const result = await apiRequest("/api/public/compliance-config");
      if (DOM.settingsSupportLink && result.contactEmail) {
        DOM.settingsSupportLink.href = `mailto:${encodeURIComponent(result.contactEmail)}`;
      } else if (DOM.settingsSupportLink) {
        DOM.settingsSupportLink.href = "privacy-policy.html#contact";
      }
    } catch (_) {
      if (DOM.settingsSupportLink) DOM.settingsSupportLink.href = "privacy-policy.html#contact";
    }
  }
  function closeAccountDeletionModal() {
    DOM.deleteAccountModal.hidden = true;
    DOM.deleteAccountForm.reset();
    DOM.deleteAccountStatus.hidden = true;
    DOM.deleteAccountStatus.textContent = "";
  }
  async function submitInAppAccountDeletion(event) {
    event.preventDefault();
    if (!DOM.deleteAccountForm.reportValidity()) return;
    DOM.confirmDeleteAccountButton.disabled = true;
    DOM.deleteAccountStatus.hidden = false;
    DOM.deleteAccountStatus.textContent = "Akkaunt va unga bog\u2018liq ma\u2019lumotlar o\u2018chirilmoqda\u2026";
    try {
      await apiRequest("/api/account", {
        method: "DELETE",
        body: { password: DOM.deleteAccountPassword.value }
      });
      try {
        localStorage.removeItem(APP_CONFIG.storageKey);
        localStorage.removeItem(PENDING_REGISTRATION_KEY);
      } catch (_) {
      }
      if (muloqSocket) muloqSocket.disconnect();
      DOM.deleteAccountStatus.textContent = "Akkaunt o\u2018chirildi. Ilovadan chiqarilyapsiz\u2026";
      window.setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      DOM.deleteAccountStatus.textContent = error.message || "O\u2018chirish yakunlanmadi. Tashqi sahifadan qayta urinib ko\u2018ring.";
      DOM.confirmDeleteAccountButton.disabled = false;
    }
  }
  function createDeviceElement(device) {
    const card = document.createElement("article");
    card.className = "device-card";
    const heading = document.createElement("div");
    heading.className = "device-card-heading";
    const identity = document.createElement("div");
    identity.className = "device-card-identity";
    const icon = document.createElement("span");
    icon.className = "device-card-icon";
    icon.innerHTML = '<i class="fa-solid fa-desktop"></i>';
    const titleWrap = document.createElement("div");
    titleWrap.className = "device-card-title-wrap";
    const title = document.createElement("strong");
    title.className = "device-card-title";
    title.textContent = device.label || "Noma'lum qurilma";
    const status = document.createElement("span");
    status.className = "device-status";
    if (device.isCurrent) {
      status.classList.add("current");
      status.textContent = "Joriy qurilma";
    } else if (device.revokedAt) {
      status.classList.add("revoked");
      status.textContent = "Hisobdan chiqarilgan";
    } else if (device.isActive) {
      status.classList.add("active");
      status.textContent = "Faol sessiya";
    } else {
      status.classList.add("inactive");
      status.textContent = "Faol emas";
    }
    titleWrap.append(title, status);
    identity.append(icon, titleWrap);
    heading.append(identity);
    const details = document.createElement("div");
    details.className = "device-card-details";
    if (device.userAgent) {
      const browser = document.createElement("p");
      browser.textContent = device.userAgent;
      details.append(browser);
    }
    const lastSeen = document.createElement("p");
    if (device.lastSeenAt) {
      const date = new Date(device.lastSeenAt);
      lastSeen.textContent = Number.isNaN(date.getTime()) ? "Oxirgi faollik vaqti noma'lum" : "Oxirgi faollik: " + formatDate(date) + " " + formatTime(date);
    } else {
      lastSeen.textContent = "Oxirgi faollik vaqti noma'lum";
    }
    details.append(lastSeen);
    card.append(heading, details);
    if (!device.isCurrent && !device.revokedAt) {
      const actions = document.createElement("div");
      actions.className = "device-card-actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "device-revoke-button";
      button.dataset.revokeDeviceId = device.id;
      button.textContent = "Bu qurilmadan chiqish";
      actions.append(button);
      card.append(actions);
    }
    return card;
  }
  async function loadDevices() {
    if (!DOM.deviceList) return;
    DOM.deviceList.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "device-list-message";
    loading.textContent = "Qurilmalar yuklanmoqda...";
    DOM.deviceList.append(loading);
    try {
      const result = await apiRequest(APP_CONFIG.endpoints.devices);
      const devices = (Array.isArray(result.devices) ? result.devices : []).filter((device) => !device.revokedAt);
      DOM.deviceList.replaceChildren();
      if (!devices.length) {
        const empty = document.createElement("p");
        empty.className = "device-list-message";
        empty.textContent = "Qurilmalar topilmadi.";
        DOM.deviceList.append(empty);
        return;
      }
      devices.forEach((device) => {
        DOM.deviceList.append(createDeviceElement(device));
      });
    } catch (error) {
      DOM.deviceList.replaceChildren();
      const message = document.createElement("p");
      message.className = "device-list-message error";
      message.textContent = error.message || "Qurilmalarni yuklab bo'lmadi.";
      DOM.deviceList.append(message);
    }
  }
  async function handleDeviceListClick(event) {
    const button = event.target.closest("[data-revoke-device-id]");
    if (!button) return;
    const deviceId = button.dataset.revokeDeviceId;
    if (!deviceId) return;
    if (!window.confirm("Ushbu qurilmani hisobdan chiqarasizmi?")) return;
    button.disabled = true;
    try {
      await apiRequest(
        APP_CONFIG.endpoints.revokeDevice + encodeURIComponent(deviceId),
        { method: "DELETE" }
      );
      showNotification("Qurilma hisobdan chiqarildi.");
      await loadDevices();
    } catch (error) {
      button.disabled = false;
      showNotification(error.message || "Amal bajarilmadi.", "error");
    }
  }
  async function handleRevokeOtherDevices() {
    if (!window.confirm(
      "Joriy qurilmadan tashqari barcha qurilmalarni hisobdan chiqarasizmi?"
    )) return;
    DOM.revokeOtherDevicesButton.disabled = true;
    try {
      const result = await apiRequest(
        APP_CONFIG.endpoints.revokeOtherDevices,
        { method: "POST" }
      );
      showNotification(
        result.message || "Boshqa qurilmalar hisobdan chiqarildi."
      );
      await loadDevices();
    } catch (error) {
      showNotification(error.message || "Amal bajarilmadi.", "error");
    } finally {
      DOM.revokeOtherDevicesButton.disabled = false;
    }
  }
  function bindEvents() {
    bindAuthEvents();
    DOM.diamondTopUpButton?.addEventListener("click", () => void openDiamondPaymentModal());
    DOM.diamondPaymentModal?.addEventListener("click", (event) => {
      if (event.target === DOM.diamondPaymentModal || event.target.closest("[data-close-diamond-payment]")) closeDiamondPaymentModal();
    });
    DOM.diamondQuantity?.addEventListener("input", updateDiamondPriceSummary);
    DOM.diamondQuantityMinus?.addEventListener("click", () => {
      DOM.diamondQuantity.value = String(Math.max(Number(DOM.diamondQuantity.min) || 5, (Number(DOM.diamondQuantity.value) || 5) - 1));
      updateDiamondPriceSummary();
    });
    DOM.diamondQuantityPlus?.addEventListener("click", () => {
      DOM.diamondQuantity.value = String(Math.min(Number(DOM.diamondQuantity.max) || 1e5, (Number(DOM.diamondQuantity.value) || 5) + 1));
      updateDiamondPriceSummary();
    });
    DOM.createDiamondOrderButton?.addEventListener("click", () => void createDiamondOrder());
    DOM.diamondReceiptFile?.addEventListener("change", () => {
      const file = DOM.diamondReceiptFile.files?.[0];
      clearDiamondReceiptPreview();
      if (!file) return;
      if (!(/* @__PURE__ */ new Set(["image/jpeg", "image/png"])).has(file.type) || file.size > 4 * 1024 * 1024) {
        setDiamondPaymentNotice(
          file.size > 4 * 1024 * 1024 ? "Chek hajmi 4 MB dan oshmasligi kerak." : "JPG yoki PNG formatidagi chek rasmini tanlang.",
          "error"
        );
        return;
      }
      diamondReceiptSelectedFile = file;
      diamondReceiptPreviewUrl = URL.createObjectURL(file);
      DOM.diamondReceiptPreview.src = diamondReceiptPreviewUrl;
      DOM.diamondReceiptPreview.hidden = false;
      DOM.diamondReceiptLabel.textContent = file.name;
      DOM.submitDiamondReceiptButton.disabled = false;
      DOM.submitDiamondReceiptButton.textContent = "Chekni yuborish";
      setDiamondPaymentNotice("");
    });
    DOM.submitDiamondReceiptButton?.addEventListener("click", () => void uploadDiamondReceipt());
    DOM.cancelDiamondOrderButton?.addEventListener("click", () => void cancelDiamondOrder());
    DOM.copyDiamondCardButton?.addEventListener("click", async () => {
      const card = String(
        diamondPaymentOrder?.providerCard || diamondPaymentConfig?.cardNumber || ""
      ).replace(/\s/g, "");
      if (!card) return;
      try {
        await navigator.clipboard.writeText(card);
        setDiamondPaymentNotice("Karta raqami nusxalandi.", "success");
      } catch (_) {
        const helper = document.createElement("textarea");
        helper.value = card;
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.append(helper);
        helper.select();
        document.execCommand("copy");
        helper.remove();
        setDiamondPaymentNotice("Karta raqami nusxalandi.", "success");
      }
    });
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
      if (event.target.closest("button, a, input, video")) return;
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
    document.getElementById("filterAgeMinSlider")?.addEventListener("input", () => syncFilterAgeRange(true, "min"));
    document.getElementById("filterAgeMaxSlider")?.addEventListener("input", () => syncFilterAgeRange(true, "max"));
    document.querySelectorAll("[data-filter-gender]").forEach((card) => card.addEventListener("click", () => {
      DOM.filterGender.value = card.dataset.filterGender;
      syncFilterChoiceCards();
    }));
    document.querySelectorAll("[data-filter-intention]").forEach((card) => card.addEventListener("click", () => {
      DOM.filterIntention.value = card.dataset.filterIntention;
      syncFilterChoiceCards();
    }));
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
    DOM.profileWizardNext?.addEventListener("click", () => advanceProfileWizard(1));
    DOM.profileWizardBack?.addEventListener("click", () => advanceProfileWizard(-1));
    document.querySelectorAll(".profile-gender-card").forEach((card) => {
      card.addEventListener("click", () => {
        DOM.editProfileGender.value = card.dataset.genderValue;
        syncProfileGenderCards();
      });
    });
    const ageSlider = document.getElementById("editProfileAgeSlider");
    ageSlider?.addEventListener("input", () => {
      DOM.editProfileAge.value = ageSlider.value;
      document.getElementById("profileAgeValue").value = `${ageSlider.value} yosh`;
    });
    document.getElementById("profileAvatarPicker")?.addEventListener("click", () => DOM.editProfileAvatar.click());
    DOM.editProfileAvatar?.addEventListener("change", () => {
      const file = DOM.editProfileAvatar.files?.[0];
      if (file) document.getElementById("profileAvatarPreview").src = URL.createObjectURL(file);
    });
    document.querySelectorAll(".profile-choice-chips").forEach((group) => {
      group.addEventListener("click", (event) => {
        const chip = event.target.closest("[data-choice-value]");
        if (!chip) return;
        const input = document.getElementById(group.dataset.choiceTarget);
        if (!input) return;
        const selected = input.value.split(",").map((value2) => value2.trim()).filter(Boolean);
        const value = chip.dataset.choiceValue;
        const updated = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
        input.value = updated.join(", ");
        syncProfileChoiceChips(group, updated);
      });
    });
    document.querySelectorAll(".profile-custom-select").forEach((group) => {
      group.querySelector(".profile-custom-select-trigger")?.addEventListener("click", () => {
        const menu = group.querySelector(".profile-custom-select-menu");
        const shouldOpen = menu.hidden;
        closeProfileCustomSelects();
        if (shouldOpen && !group.classList.contains("is-disabled")) {
          menu.hidden = false;
          group.classList.add("is-open");
          group.querySelector(".profile-custom-select-trigger").setAttribute("aria-expanded", "true");
          const search = group.querySelector(".profile-custom-select-search");
          search.value = "";
          filterProfileCustomOptions(group, "");
          search.focus();
        }
      });
      group.querySelector(".profile-custom-select-search")?.addEventListener("input", (event) => {
        filterProfileCustomOptions(group, event.target.value);
      });
      group.querySelector(".profile-custom-select-search")?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeProfileCustomSelects();
      });
      group.querySelector(".profile-custom-select-options")?.addEventListener("click", (event) => {
        const option = event.target.closest("[data-option-value]");
        if (!option || option.disabled) return;
        const select = document.getElementById(group.dataset.selectTarget);
        select.value = option.dataset.optionValue;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        closeProfileCustomSelects();
        refreshProfileCustomSelects();
      });
    });
    document.addEventListener("click", (event) => {
      if (!event.target.closest(".profile-custom-select")) closeProfileCustomSelects();
    });
    DOM.editProfileForm?.addEventListener("submit", saveMyProfile);
    DOM.settingsButton?.addEventListener("click", openDeviceManagement);
    DOM.openDeleteAccountButton?.addEventListener("click", () => {
      if (!state.isAuthenticated) return;
      DOM.deviceManagementModal.hidden = true;
      DOM.deleteAccountModal.hidden = false;
      DOM.deleteAccountPassword.focus();
    });
    DOM.closeDeleteAccountModal?.addEventListener("click", closeAccountDeletionModal);
    DOM.cancelDeleteAccountButton?.addEventListener("click", closeAccountDeletionModal);
    DOM.deleteAccountModal?.addEventListener("click", (event) => {
      if (event.target === DOM.deleteAccountModal) closeAccountDeletionModal();
    });
    DOM.deleteAccountForm?.addEventListener("submit", submitInAppAccountDeletion);
    DOM.closeDeviceManagementModal?.addEventListener(
      "click",
      closeDeviceManagement
    );
    DOM.deviceManagementModal?.addEventListener("click", (event) => {
      if (event.target === DOM.deviceManagementModal) {
        closeDeviceManagement();
      }
    });
    DOM.refreshDevicesButton?.addEventListener("click", loadDevices);
    DOM.deviceList?.addEventListener("click", handleDeviceListClick);
    DOM.revokeOtherDevicesButton?.addEventListener(
      "click",
      handleRevokeOtherDevices
    );
    DOM.chatMoreButton?.addEventListener("click", () => {
      openProfile(state.selectedUserId);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      closeAuthModal();
      closeDeviceManagement();
      closeAccountDeletionModal();
      closeFilterModal();
      closeMobileProfile();
      closeMobileChat();
      closeMyProfileEditor();
      closeDiamondPaymentModal();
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
      const ageSlider = document.getElementById("editProfileAgeSlider");
      ageSlider.value = user.age || 1;
      DOM.editProfileAge.value = ageSlider.value;
      document.getElementById("profileAgeValue").value = `${ageSlider.value} yosh`;
      DOM.editProfileGender.value = user.gender || "male";
      syncProfileGenderCards();
      DOM.editProfileRegion.value = user.region || "";
      populateDistrictSelect(
        DOM.editProfileDistrict,
        DOM.editProfileRegion.value,
        {
          selectedValue: user.district || "",
          placeholder: "Tumanni tanlang"
        }
      );
      refreshProfileCustomSelects();
      DOM.editProfileMaritalStatus.value = user.maritalStatus || "";
      DOM.editProfileChildrenCount.value = user.childrenCount || "";
      updateChildrenCountVisibility();
      DOM.editProfileBio.value = user.bio || "";
      DOM.editProfileInterests.value = Array.isArray(user.interests) ? user.interests.join(", ") : "";
      DOM.editProfileLanguages.value = Array.isArray(user.languages) ? user.languages.join(", ") : "";
      document.querySelectorAll(".profile-choice-chips").forEach((group) => {
        const input = document.getElementById(group.dataset.choiceTarget);
        syncProfileChoiceChips(group, input?.value.split(",").map((value) => value.trim()).filter(Boolean) || []);
      });
      DOM.editProfileIntention.value = user.intention || "communication";
      DOM.editProfileAvatar.value = "";
      DOM.editProfileAvatar.required = !user.hasAvatar;
      document.getElementById("profileAvatarPreview").src = user.avatar || APP_CONFIG.defaultAvatar;
      DOM.editProfileModal.hidden = false;
      resetProfileWizard();
    } catch (error) {
      console.error("Profilni ochishda xatolik:", error);
      showNotification(
        error.message || "Profilni yuklab bo'lmadi.",
        "error"
      );
    }
  }
  var profileWizardIndex = 0;
  var profileWizardAnimating = false;
  function syncProfileGenderCards() {
    document.querySelectorAll(".profile-gender-card").forEach((card) => {
      const selected = card.dataset.genderValue === DOM.editProfileGender.value;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-pressed", String(selected));
    });
  }
  function closeProfileCustomSelects() {
    document.querySelectorAll(".profile-custom-select").forEach((group) => {
      group.querySelector(".profile-custom-select-menu").hidden = true;
      group.querySelector(".profile-custom-select-trigger").setAttribute("aria-expanded", "false");
      group.classList.remove("is-open");
    });
  }
  function refreshProfileCustomSelects() {
    document.querySelectorAll(".profile-custom-select").forEach((group) => {
      const select = document.getElementById(group.dataset.selectTarget);
      if (!select) return;
      const trigger = group.querySelector(".profile-custom-select-trigger");
      const selected = select.options[select.selectedIndex];
      trigger.querySelector("span").textContent = selected?.textContent || "Tanlang";
      trigger.disabled = select.disabled;
      group.classList.toggle("is-disabled", select.disabled);
      const options = group.querySelector(".profile-custom-select-options");
      options.replaceChildren(...[...select.options].map((item) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "profile-custom-select-option";
        button.dataset.optionValue = item.value;
        button.textContent = item.textContent;
        button.disabled = item.disabled || !item.value;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", String(item.selected));
        button.classList.toggle("is-selected", item.selected);
        return button;
      }));
    });
  }
  function filterProfileCustomOptions(group, query) {
    const normalized = query.trim().toLocaleLowerCase();
    group.querySelectorAll(".profile-custom-select-option").forEach((option) => {
      option.hidden = !option.textContent.toLocaleLowerCase().includes(normalized);
    });
  }
  function syncProfileChoiceChips(group, selectedValues) {
    const selected = new Set(selectedValues);
    const knownValues = new Set([...group.querySelectorAll("[data-choice-value]")].map((chip) => chip.dataset.choiceValue));
    selectedValues.filter((value) => !knownValues.has(value)).forEach((value) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "profile-choice-chip";
      chip.dataset.choiceValue = value;
      chip.textContent = value;
      group.append(chip);
    });
    group.querySelectorAll("[data-choice-value]").forEach((chip) => {
      const isSelected = selected.has(chip.dataset.choiceValue);
      chip.classList.toggle("is-selected", isSelected);
      chip.setAttribute("aria-pressed", String(isSelected));
    });
  }
  function getProfileWizardSteps() {
    return [...document.querySelectorAll("#editProfileForm .profile-wizard-step")].filter((step) => step.id !== "editProfileChildrenCountGroup" || DOM.editProfileMaritalStatus.value === "divorced");
  }
  function resetProfileWizard() {
    profileWizardIndex = 0;
    profileWizardAnimating = false;
    renderProfileWizard();
  }
  function advanceProfileWizard(direction) {
    if (profileWizardAnimating) return;
    const steps = getProfileWizardSteps();
    const onReview = profileWizardIndex >= steps.length;
    const current = onReview ? document.getElementById("profileWizardReview") : steps[profileWizardIndex];
    if (direction < 0 && profileWizardIndex === 0) return;
    if (direction > 0 && current && !onReview) {
      const field = current.querySelector("input, select, textarea");
      if (field?.required && !field.checkValidity()) {
        const message = field.validity.valueMissing ? "Iltimos, ma\u2019lumotni to\u2018ldiring." : field.validity.rangeUnderflow ? "Yosh kamida 1 bo\u2018lishi kerak." : field.validity.rangeOverflow ? "Kiritilgan qiymat ruxsat etilgan chegaradan oshdi." : "Iltimos, to\u2018g\u2018ri ma\u2019lumot kiriting.";
        showProfileWizardError(field, message);
        return;
      }
      if (field?.type === "file" && field.files?.length) {
        const file = field.files[0];
        if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
          showProfileWizardError(field, "JPG, PNG yoki WebP formatidagi rasm tanlang.");
          return;
        }
      }
    }
    if (!current) return;
    profileWizardAnimating = true;
    current.classList.remove("wizard-step-enter");
    current.classList.add("wizard-step-exit");
    window.setTimeout(() => {
      profileWizardIndex = Math.max(0, Math.min(steps.length, profileWizardIndex + direction));
      current.classList.remove("wizard-step-exit");
      if (profileWizardIndex === steps.length) renderProfileWizardSummary();
      renderProfileWizard();
      profileWizardAnimating = false;
    }, 160);
  }
  function showProfileWizardError(field, message) {
    let error = field.parentElement.querySelector(".profile-wizard-error");
    if (!error) {
      error = document.createElement("p");
      error.className = "profile-wizard-error";
      error.setAttribute("role", "alert");
      field.insertAdjacentElement("afterend", error);
    }
    error.textContent = message;
    field.setAttribute("aria-invalid", "true");
    const clear = () => {
      error.remove();
      field.removeAttribute("aria-invalid");
    };
    field.addEventListener("input", clear, { once: true });
    field.addEventListener("change", clear, { once: true });
    field.focus();
  }
  function renderProfileWizard() {
    const steps = getProfileWizardSteps();
    const review = document.getElementById("profileWizardReview");
    const onReview = profileWizardIndex >= steps.length;
    steps.forEach((step, index) => {
      step.hidden = onReview || index !== profileWizardIndex;
      step.classList.toggle("wizard-step-enter", !step.hidden);
    });
    if (review) review.hidden = !onReview;
    const label = document.getElementById("profileWizardStepLabel");
    const progress = document.getElementById("profileWizardProgress");
    const title = steps[profileWizardIndex]?.dataset.stepTitle || "Tekshirish";
    const prompt = steps[profileWizardIndex]?.dataset.stepPrompt;
    if (label) label.textContent = onReview ? "Tekshirish" : `${profileWizardIndex + 1} / ${steps.length} \xB7 ${title}`;
    if (progress) progress.style.width = `${onReview ? 100 : (profileWizardIndex + 1) / steps.length * 100}%`;
    const heading = document.querySelector("#editProfileModal .modal-header h2");
    if (heading) heading.textContent = onReview ? "Profilni tasdiqlash" : prompt;
    const back = document.getElementById("profileWizardBack");
    const next = document.getElementById("profileWizardNext");
    if (back) {
      back.hidden = onReview || profileWizardIndex === 0;
      back.disabled = onReview || profileWizardIndex === 0;
    }
    if (next) next.hidden = onReview;
    if (DOM.saveProfileButton) DOM.saveProfileButton.hidden = !onReview;
  }
  function renderProfileWizardSummary() {
    const target = document.getElementById("profileWizardSummary");
    if (!target) return;
    const fields = [
      ["Ism", DOM.editProfileName.value.trim()],
      ["Yosh", `${DOM.editProfileAge.value} yosh`],
      ["Jins", DOM.editProfileGender.selectedOptions[0]?.textContent],
      ["Viloyat", DOM.editProfileRegion.value],
      ["Shahar / tuman", DOM.editProfileDistrict.value],
      ["Oilaviy holat", DOM.editProfileMaritalStatus.selectedOptions[0]?.textContent],
      ["Farzandlar", DOM.editProfileChildrenCountGroup.hidden ? "\u2014" : DOM.editProfileChildrenCount.selectedOptions[0]?.textContent],
      ["Men haqimda", DOM.editProfileBio.value.trim() || "\u2014"],
      ["Qiziqishlar", DOM.editProfileInterests.value.trim() || "\u2014"],
      ["Tillar", DOM.editProfileLanguages.value.trim() || "\u2014"],
      ["Maqsad", DOM.editProfileIntention.selectedOptions[0]?.textContent],
      ["Rasm", DOM.editProfileAvatar.files[0]?.name || (DOM.editProfileAvatar.required ? "Rasm tanlanmagan" : "O\u2018zgartirilmaydi")]
    ];
    target.innerHTML = fields.map(([name, value]) => `<div><span>${escapeHTML(name)}</span><strong>${escapeHTML(value || "\u2014")}</strong></div>`).join("");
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
