// Service worker: único propietario del almacenamiento. Resuelve qué velocidad
// corresponde a cada sitio, actualiza el badge y hace de puente entre el popup, la
// página de opciones y los content scripts.
//
// PROTOCOLO DE MENSAJES
// Todos los mensajes son objetos con un campo "type". Si una petición falla, la
// respuesta es { error }.
//
// content -> background
//   { type: "frameReady", hostname }
//     El marco ha encontrado su primer medio. Responde con frameConfig.
//   { type: "speedChanged", hostname, speed, shouldPersist }
//     Velocidad vigente en el marco. shouldPersist es true si la ha elegido el usuario
//     con un atajo, y false si solo hay que reflejarla en el badge.
//
// popup -> background
//   { type: "getTabState", tabId }                                Responde con tabState.
//   { type: "setTabSpeed", tabId, hostname, speed, shouldPersist }
//   { type: "setRemember", tabId, hostname, enabled, speed }
//   { type: "setDisabled", tabId, hostname, enabled }
//
// opciones -> background
//   { type: "getSettings" }                                       Responde con settings.
//   { type: "saveSettings", settings }                            Responde con settings.
//   { type: "resetSettings" }                                     Responde con settings.
//
// background -> content
//   { type: "getFrameState" }       Responde { hostname, hasMedia, speed }.
//   { type: "setSpeed", speed }     Aplica la velocidad a todos los medios del marco.
//   { type: "siteChanged", hostname, disabled, speed, lastSpeed }
//   { type: "settingsChanged", settings }
//
// Estructuras
//   frameConfig: { settings, disabled, speed, lastSpeed }
//   tabState:    { available: false } o
//                { available: true, hostname, hasMedia, speed, remember, disabled,
//                  useGlobalSpeed }
//   settings:    { shortcuts: { [acción]: tecla }, preservePitch, useGlobalSpeed }
//
// ALMACENAMIENTO
//   local.settings       Ajustes de la página de opciones.
//   local.globalSpeed    { speed, lastSpeed } común a todos los sitios.
//   local.sites          { [hostname]: { speed, lastSpeed, remember, disabled } }
//   session.sites        Igual, para incógnito: nunca llega al disco.
//   session["tab:<id>"]  { [documentId]: { frameId, updatedAt } }, marcos con medios.

const minSpeed = 0.1;
const maxSpeed = 16;
const normalSpeed = 1;
const badgeColor = "#c2410c";
const badgeTextColor = "#ffffff";
const maxTrackedFrames = 20;

const defaultSettings = {
  shortcuts: {
    speedUp: "d",
    speedDown: "s",
    resetSpeed: "r",
    toggleSpeed: "g",
    rewind: "z",
    forward: "x",
    toggleIndicator: "v"
  },
  preservePitch: true,
  useGlobalSpeed: false
};

const defaultSite = { speed: normalSpeed, lastSpeed: null, remember: true, disabled: false };

// Guardar es leer, modificar y escribir de forma asíncrona. Sin esta cola, dos
// mensajes seguidos (mantener pulsado un atajo) podrían pisarse.
let writeQueue = Promise.resolve();

function enqueue(task) {
  const result = writeQueue.then(task);
  // El error lo recibe quien llama; aquí solo se evita que bloquee la cola.
  writeQueue = result.catch(() => {});
  return result;
}

function normalizeSpeed(value) {
  if (!Number.isFinite(value)) {
    throw new TypeError("La velocidad no es un número");
  }
  return Math.round(Math.min(maxSpeed, Math.max(minSpeed, value)) * 100) / 100;
}

function requireHostname(hostname) {
  if (typeof hostname !== "string" || hostname === "") {
    throw new TypeError("Falta el nombre del sitio");
  }
  return hostname;
}

// Ajustes

function isValidKey(key) {
  // La cadena vacía significa "sin atajo".
  return key === "" || (typeof key === "string" && key.length === 1 && key.trim() !== "");
}

function normalizeSettings(rawSettings) {
  const shortcuts = {};
  for (const [action, defaultKey] of Object.entries(defaultSettings.shortcuts)) {
    const key = rawSettings?.shortcuts?.[action];
    shortcuts[action] = isValidKey(key) ? key.toLowerCase() : defaultKey;
  }
  return {
    shortcuts,
    preservePitch: Boolean(rawSettings?.preservePitch ?? defaultSettings.preservePitch),
    useGlobalSpeed: Boolean(rawSettings?.useGlobalSpeed ?? defaultSettings.useGlobalSpeed)
  };
}

async function loadSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return normalizeSettings(settings);
}

async function storeSettings(rawSettings) {
  const settings = normalizeSettings(rawSettings);
  const usedKeys = Object.values(settings.shortcuts).filter(Boolean);
  if (new Set(usedKeys).size !== usedKeys.length) {
    throw new Error("Hay una tecla asignada a dos acciones");
  }
  await chrome.storage.local.set({ settings });
  await broadcast({ type: "settingsChanged", settings });
  return settings;
}

// Sitios

async function loadSites(area) {
  const { sites } = await area.get("sites");
  return sites ?? {};
}

function readSite(sites, hostname) {
  return Object.hasOwn(sites, hostname) ? sites[hostname] : {};
}

async function loadSite(hostname, isIncognito) {
  const site = { ...defaultSite, ...readSite(await loadSites(chrome.storage.local), hostname) };
  if (isIncognito) {
    Object.assign(site, readSite(await loadSites(chrome.storage.session), hostname));
  }
  return site;
}

async function saveSite(hostname, isIncognito, changes) {
  const area = isIncognito ? chrome.storage.session : chrome.storage.local;
  const sites = await loadSites(area);
  const site = { ...(await loadSite(hostname, isIncognito)), ...changes };
  const isDefault = Object.keys(defaultSite).every((name) => site[name] === defaultSite[name]);
  // En incógnito se guarda aunque sea el valor por defecto: tiene que tapar lo que
  // haya en el almacenamiento normal.
  if (isDefault && !isIncognito) {
    delete sites[hostname];
  } else {
    sites[hostname] = site;
  }
  await area.set({ sites });
}

function buildSpeedRecord(speed, previousLastSpeed) {
  return { speed, lastSpeed: speed === normalSpeed ? previousLastSpeed : speed };
}

async function loadGlobalSpeed() {
  const { globalSpeed } = await chrome.storage.local.get("globalSpeed");
  return globalSpeed ?? { speed: normalSpeed, lastSpeed: null };
}

// Velocidad con la que deben empezar los medios nuevos de un sitio.
async function resolveSite(hostname, isIncognito) {
  const [settings, site] = await Promise.all([loadSettings(), loadSite(hostname, isIncognito)]);
  const { speed, lastSpeed } = settings.useGlobalSpeed ? await loadGlobalSpeed() : site;
  return { settings, remember: site.remember, disabled: site.disabled, speed, lastSpeed };
}

async function persistSpeed(hostname, isIncognito, speed) {
  const { useGlobalSpeed } = await loadSettings();
  if (useGlobalSpeed) {
    const { lastSpeed } = await loadGlobalSpeed();
    await chrome.storage.local.set({ globalSpeed: buildSpeedRecord(speed, lastSpeed) });
    return;
  }
  const site = await loadSite(hostname, isIncognito);
  if (site.remember) {
    await saveSite(hostname, isIncognito, buildSpeedRecord(speed, site.lastSpeed));
  }
}

// Pestañas y badge

function getTabKey(tabId) {
  return `tab:${tabId}`;
}

async function loadTrackedFrames(tabId) {
  const tabKey = getTabKey(tabId);
  return (await chrome.storage.session.get(tabKey))[tabKey] ?? {};
}

function sortByRecency(frames) {
  return Object.entries(frames).sort(
    ([, first], [, second]) => second.updatedAt - first.updatedAt
  );
}

// Recuerda qué documentos tienen medios para poder preguntarles desde el popup. No
// hace falta detectar navegaciones: los documentos que ya no existen no responden.
async function trackFrame({ tab, frameId, documentId }) {
  const otherFrames = sortByRecency(await loadTrackedFrames(tab.id))
    .filter(([otherId, frame]) => otherId !== documentId && frame.frameId !== frameId)
    .slice(0, maxTrackedFrames - 1);
  const frames = Object.fromEntries(otherFrames);
  frames[documentId] = { frameId, updatedAt: Date.now() };
  await chrome.storage.session.set({ [getTabKey(tab.id)]: frames });
}

function formatBadge(speed) {
  if (speed === normalSpeed) {
    return "";
  }
  // En el badge caben cuatro caracteres.
  return String(speed >= 10 ? Math.round(speed * 10) / 10 : speed);
}

async function updateBadge(tabId, speed) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: badgeColor });
    await chrome.action.setBadgeTextColor({ tabId, color: badgeTextColor });
    await chrome.action.setBadgeText({ tabId, text: formatBadge(speed) });
  } catch (error) {
    // La pestaña puede cerrarse entre el mensaje y la actualización.
    console.debug("No se ha podido actualizar el badge", error);
  }
}

async function sendToTab(tabId, message, options = {}) {
  try {
    return await chrome.tabs.sendMessage(tabId, message, options);
  } catch {
    // Sin receptor: página interna, marco ya cerrado o pestaña anterior a la instalación.
    return null;
  }
}

async function broadcast(message, matchesTab = () => true) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter(matchesTab).map((tab) => sendToTab(tab.id, message)));
}

// Mensajes

async function handleFrameReady({ hostname }, sender) {
  const { settings, disabled, speed, lastSpeed } = await resolveSite(
    requireHostname(hostname),
    sender.tab.incognito
  );
  await trackFrame(sender);
  // Un marco a 1x no borra el badge: otro marco de la pestaña puede ir a otra velocidad.
  if (!disabled && speed !== normalSpeed) {
    await updateBadge(sender.tab.id, speed);
  }
  return { settings, disabled, speed, lastSpeed };
}

async function handleSpeedChanged({ hostname, speed, shouldPersist }, sender) {
  const validSpeed = normalizeSpeed(speed);
  await trackFrame(sender);
  await updateBadge(sender.tab.id, validSpeed);
  if (shouldPersist) {
    await persistSpeed(requireHostname(hostname), sender.tab.incognito, validSpeed);
  }
}

async function handleGetTabState({ tabId }) {
  const topFrame = await sendToTab(tabId, { type: "getFrameState" }, { frameId: 0 });
  if (!topFrame) {
    return { available: false };
  }
  const { incognito } = await chrome.tabs.get(tabId);
  const site = await resolveSite(topFrame.hostname, incognito);
  const trackedFrames = sortByRecency(await loadTrackedFrames(tabId));
  const replies = await Promise.all(
    trackedFrames.map(([documentId]) => sendToTab(tabId, { type: "getFrameState" }, { documentId }))
  );
  const mediaFrame = replies.find((reply) => reply?.hasMedia);
  return {
    available: true,
    hostname: topFrame.hostname,
    hasMedia: Boolean(mediaFrame),
    speed: site.disabled ? normalSpeed : (mediaFrame?.speed ?? topFrame.speed ?? site.speed),
    remember: site.remember,
    disabled: site.disabled,
    useGlobalSpeed: site.settings.useGlobalSpeed
  };
}

async function handleSetTabSpeed({ tabId, hostname, speed, shouldPersist }) {
  const validSpeed = normalizeSpeed(speed);
  await sendToTab(tabId, { type: "setSpeed", speed: validSpeed });
  await updateBadge(tabId, validSpeed);
  if (shouldPersist) {
    const { incognito } = await chrome.tabs.get(tabId);
    await persistSpeed(requireHostname(hostname), incognito, validSpeed);
  }
}

async function handleSetRemember({ tabId, hostname, enabled, speed }) {
  const { incognito } = await chrome.tabs.get(tabId);
  // Al desactivar se olvida lo guardado; al activar se guarda la velocidad actual.
  const speedRecord = buildSpeedRecord(enabled ? normalizeSpeed(speed) : normalSpeed, null);
  await saveSite(requireHostname(hostname), incognito, {
    remember: Boolean(enabled),
    ...speedRecord
  });
}

async function handleSetDisabled({ tabId, hostname, enabled }) {
  const { incognito } = await chrome.tabs.get(tabId);
  await saveSite(requireHostname(hostname), incognito, { disabled: Boolean(enabled) });
  const { disabled, speed, lastSpeed } = await resolveSite(hostname, incognito);
  await broadcast(
    { type: "siteChanged", hostname, disabled, speed, lastSpeed },
    (tab) => tab.incognito === incognito
  );
  await updateBadge(tabId, disabled ? normalSpeed : speed);
}

async function handleTabRemoved(tabId) {
  await chrome.storage.session.remove(getTabKey(tabId));
  const tabs = await chrome.tabs.query({});
  if (!tabs.some((tab) => tab.incognito)) {
    await chrome.storage.session.remove("sites");
  }
}

// getTabState queda fuera de la cola: espera a los content scripts, que a su vez
// pueden estar esperando la respuesta de un frameReady encolado.
const messageHandlers = {
  frameReady: (message, sender) => enqueue(() => handleFrameReady(message, sender)),
  speedChanged: (message, sender) => enqueue(() => handleSpeedChanged(message, sender)),
  getTabState: handleGetTabState,
  setTabSpeed: (message) => enqueue(() => handleSetTabSpeed(message)),
  setRemember: (message) => enqueue(() => handleSetRemember(message)),
  setDisabled: (message) => enqueue(() => handleSetDisabled(message)),
  getSettings: loadSettings,
  saveSettings: (message) => enqueue(() => storeSettings(message.settings)),
  resetSettings: () => enqueue(() => storeSettings(defaultSettings))
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!Object.hasOwn(messageHandlers, message?.type)) {
    return false;
  }
  messageHandlers[message.type](message, sender).then(
    (response) => sendResponse(response ?? {}),
    (error) => {
      console.warn(`Error al procesar ${message.type}`, error);
      sendResponse({ error: error.message });
    }
  );
  // Mantiene abierto el canal hasta que se llame a sendResponse.
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(() => handleTabRemoved(tabId)).catch((error) => {
    console.warn("No se ha podido limpiar el estado de la pestaña", error);
  });
});
