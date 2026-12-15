// Content script: detecta los medios de su marco, les aplica la velocidad y atiende los
// atajos de teclado. Cada iframe ejecuta su propia copia (all_frames), así que ninguna
// instancia toca medios de otro marco.
//
// El protocolo de mensajes está documentado al inicio de background.js.

(() => {
  "use strict";

  const mediaSelector = "video, audio";
  const minSpeed = 0.1;
  const maxSpeed = 16;
  const normalSpeed = 1;
  const speedStep = 0.25;
  const seekSeconds = 10;
  const speedTolerance = 0.001;

  const mutationDebounceMs = 100;
  const lateHostDelayMs = 2000;
  const maxRateRetries = 5;
  const retryWindowMs = 10000;

  const indicatorVisibleMs = 2000;
  const indicatorFadeMs = 250;
  const indicatorMargin = 8;

  // Estado de cada medio:
  //   desiredSpeed       Velocidad que debería tener.
  //   isEnforced         Si hay que defenderla frente a los cambios del reproductor.
  //   isOwnChange        Bandera interna del guardia de ratechange.
  //   retryCount         Reaplicaciones hechas en la ventana actual.
  //   lastRetryAt        Momento de la última reaplicación.
  //   lastInteractionAt  Último clic del usuario sobre el medio.
  const mediaStates = new WeakMap();

  // Un WeakMap no se puede recorrer. Las referencias débiles permiten hacerlo sin
  // retener en memoria los medios que la página descarta.
  const mediaReferences = new Set();

  const frameState = {
    config: null,
    configRequest: null,
    // Velocidad con la que arrancan los medios nuevos del marco.
    baseSpeed: normalSpeed,
    // Última velocidad distinta de 1x, para alternar.
    lastSpeed: null,
    // Última velocidad comunicada al background.
    reportedSpeed: normalSpeed,
    // El usuario ha elegido velocidad antes de que llegara la configuración.
    hasExplicitSpeed: false,
    shortcutActions: new Map()
  };

  // Utilidades

  function normalizeSpeed(speed) {
    return Math.round(Math.min(maxSpeed, Math.max(minSpeed, speed)) * 100) / 100;
  }

  function isSameSpeed(firstSpeed, secondSpeed) {
    return Math.abs(firstSpeed - secondSpeed) < speedTolerance;
  }

  function isActive() {
    return frameState.config !== null && !frameState.config.disabled;
  }

  // El sitio es el de la pestaña, también dentro de un iframe: así el popup y los
  // reproductores incrustados comparten la misma memoria.
  function getSiteHostname() {
    const { ancestorOrigins, hostname } = window.location;
    const topOrigin = ancestorOrigins[ancestorOrigins.length - 1];
    const topHostname = URL.canParse(topOrigin) ? new URL(topOrigin).hostname : "";
    // Las páginas file:// no tienen hostname.
    return topHostname || hostname || "file";
  }

  const siteHostname = getSiteHostname();

  async function sendToBackground(message) {
    try {
      const response = await chrome.runtime.sendMessage(message);
      if (response?.error) {
        throw new Error(response.error);
      }
      return response;
    } catch (error) {
      // Ocurre al recargar la extensión con la página abierta: esta copia queda huérfana.
      console.debug("speedController: sin respuesta de la extensión", error);
      return null;
    }
  }

  function reportSpeed(speed, shouldPersist) {
    if (!shouldPersist && isSameSpeed(speed, frameState.reportedSpeed)) {
      return;
    }
    frameState.reportedSpeed = speed;
    sendToBackground({ type: "speedChanged", hostname: siteHostname, speed, shouldPersist });
  }

  function getMediaElements() {
    const mediaElements = [];
    for (const reference of mediaReferences) {
      const media = reference.deref();
      if (!media) {
        mediaReferences.delete(reference);
      } else if (media.isConnected) {
        mediaElements.push(media);
      }
    }
    return mediaElements;
  }

  // Aplicación de la velocidad
  //
  // Algunos reproductores restauran su propia velocidad al cargar un vídeo, tras un
  // anuncio o de forma periódica. El mecanismo para mantener la elegida es:
  //
  //   1. assignRate activa isOwnChange antes de asignar playbackRate. El evento
  //      ratechange llega más tarde, en otra tarea, y por eso la bandera vive en el
  //      estado del medio y no se puede bajar justo después de asignar.
  //   2. handleRateChange consume la bandera. Si el cambio es propio y la velocidad es la
  //      deseada, no hace nada: aquí se corta el bucle asignar -> evento -> asignar.
  //   3. Si la velocidad no es la deseada, la ha cambiado el reproductor y se reaplica,
  //      hasta maxRateRetries veces. El contador vuelve a cero cuando pasan
  //      retryWindowMs sin conflictos.
  //   4. Agotados los intentos se cede: isEnforced pasa a false y se acepta la velocidad
  //      del reproductor hasta que el usuario elija otra o se cargue un vídeo nuevo.
  //
  // A 1x no se defiende nada. Si el usuario no ha pedido otra velocidad, el menú nativo
  // del reproductor tiene que seguir funcionando.

  function assignRate(media, state) {
    try {
      media.preservesPitch = frameState.config.settings.preservePitch;
      // Sin cambio real no hay evento, y la bandera quedaría activada.
      if (!isSameSpeed(media.playbackRate, state.desiredSpeed)) {
        state.isOwnChange = true;
        media.playbackRate = state.desiredSpeed;
      }
      return true;
    } catch (error) {
      // El navegador lanza NotSupportedError si no admite esa velocidad.
      state.isOwnChange = false;
      state.isEnforced = false;
      console.debug("speedController: velocidad rechazada", error);
      return false;
    }
  }

  function applySpeed(media, speed) {
    const state = mediaStates.get(media);
    state.desiredSpeed = speed;
    state.isEnforced = speed !== normalSpeed;
    state.retryCount = 0;
    return assignRate(media, state);
  }

  function consumeRetry(state) {
    const now = Date.now();
    if (now - state.lastRetryAt > retryWindowMs) {
      state.retryCount = 0;
    }
    if (state.retryCount >= maxRateRetries) {
      return false;
    }
    state.retryCount += 1;
    state.lastRetryAt = now;
    return true;
  }

  function handleRateChange(event) {
    const media = event.currentTarget;
    const state = mediaStates.get(media);
    const isOwnChange = state.isOwnChange;
    state.isOwnChange = false;
    if (!isActive()) {
      return;
    }
    const isDesiredSpeed = isSameSpeed(media.playbackRate, state.desiredSpeed);
    if (isDesiredSpeed && (isOwnChange || state.isEnforced)) {
      return;
    }
    if (state.isEnforced && consumeRetry(state)) {
      assignRate(media, state);
      return;
    }
    state.isEnforced = false;
    acceptPlayerSpeed(media);
  }

  // Refleja una velocidad puesta por el reproductor sin guardarla ni imponerla.
  function acceptPlayerSpeed(media) {
    const target = selectTarget();
    // Hay reproductores que usan velocidad 0 para almacenar en búfer.
    if (media.playbackRate <= 0 || (target && target !== media)) {
      return;
    }
    reportSpeed(normalizeSpeed(media.playbackRate), false);
    refreshIndicator(media);
  }

  // Cargar otro vídeo en el mismo elemento devuelve playbackRate a su valor por defecto.
  function handleLoadedMetadata(event) {
    const state = mediaStates.get(event.currentTarget);
    if (isActive() && state.desiredSpeed !== normalSpeed) {
      applySpeed(event.currentTarget, state.desiredSpeed);
    }
  }

  function startMedia(media) {
    if (isActive() && frameState.baseSpeed !== normalSpeed) {
      applySpeed(media, frameState.baseSpeed);
    }
  }

  // Devuelve a 1x solo lo que había cambiado la extensión.
  function releaseMedia(media) {
    if (mediaStates.get(media).isEnforced) {
      applySpeed(media, normalSpeed);
    }
  }

  function setBaseSpeed(speed) {
    frameState.baseSpeed = speed;
    frameState.hasExplicitSpeed = true;
    if (speed !== normalSpeed) {
      frameState.lastSpeed = speed;
    }
  }

  // Cambio pedido con un atajo: afecta solo al medio objetivo y a los que se carguen luego.
  function changeSpeed(media, requestedSpeed) {
    const speed = normalizeSpeed(requestedSpeed);
    if (applySpeed(media, speed)) {
      setBaseSpeed(speed);
      reportSpeed(speed, true);
    }
    showIndicator(media);
  }

  // Cambio pedido desde el popup: afecta a todos los medios del marco. El background ya
  // se encarga del badge y de guardarlo.
  function changeFrameSpeed(speed) {
    setBaseSpeed(speed);
    frameState.reportedSpeed = speed;
    if (!isActive()) {
      return;
    }
    getMediaElements().forEach((media) => applySpeed(media, speed));
    const target = selectTarget();
    if (target) {
      showIndicator(target);
    }
  }

  // Selección del medio objetivo

  function getVisibleArea(media) {
    if (!media.isConnected || !media.checkVisibility({ checkVisibilityCSS: true })) {
      return 0;
    }
    const bounds = media.getBoundingClientRect();
    const width = Math.min(bounds.right, window.innerWidth) - Math.max(bounds.left, 0);
    const height = Math.min(bounds.bottom, window.innerHeight) - Math.max(bounds.top, 0);
    return Math.max(width, 0) * Math.max(height, 0);
  }

  // document.activeElement se detiene en el elemento que aloja el shadow DOM.
  function getDeepActiveElement() {
    let activeElement = document.activeElement;
    while (activeElement?.shadowRoot?.activeElement) {
      activeElement = activeElement.shadowRoot.activeElement;
    }
    return activeElement;
  }

  // Los reproductores propios suelen dar el foco a un contenedor y no al vídeo, así que
  // también cuenta que el foco esté en uno de sus antecesores.
  function hasFocus(media, activeElement) {
    if (!activeElement || [document.body, document.documentElement].includes(activeElement)) {
      return false;
    }
    let node = media;
    while (node && node !== activeElement) {
      node = node.parentNode ?? node.host;
    }
    return Boolean(node);
  }

  // Solo compiten los medios visibles. Cada criterio desempata el anterior: en
  // reproducción, con el foco, último con el que se interactuó y mayor superficie.
  function selectTarget() {
    const activeElement = getDeepActiveElement();
    const candidates = getMediaElements()
      .map((media) => ({
        media,
        isPlaying: !media.paused && !media.ended,
        isFocused: hasFocus(media, activeElement),
        lastInteractionAt: mediaStates.get(media).lastInteractionAt,
        area: getVisibleArea(media)
      }))
      .filter((candidate) => candidate.area > 0);
    candidates.sort(
      (first, second) =>
        second.isPlaying - first.isPlaying ||
        second.isFocused - first.isFocused ||
        second.lastInteractionAt - first.lastInteractionAt ||
        second.area - first.area
    );
    return candidates[0]?.media ?? null;
  }

  // Se compara por coordenadas porque los controles del reproductor suelen tapar el vídeo
  // y recibir ellos el clic.
  function handlePointerDown(event) {
    for (const media of getMediaElements()) {
      const bounds = media.getBoundingClientRect();
      const isInside =
        event.clientX >= bounds.left &&
        event.clientX <= bounds.right &&
        event.clientY >= bounds.top &&
        event.clientY <= bounds.bottom;
      if (isInside && getVisibleArea(media) > 0) {
        mediaStates.get(media).lastInteractionAt = Date.now();
      }
    }
  }

  // Indicador

  const indicatorState = {
    element: null,
    media: null,
    isVisible: false,
    isPinned: false,
    hideTimer: null,
    resizeObserver: null
  };

  function createIndicator() {
    const element = document.createElement("div");
    element.className = "speedControllerIndicator";
    element.popover = "manual";
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  // En pantalla completa el indicador va dentro del elemento ampliado. Hay tres casos en
  // los que un hijo no se pintaría: el propio <video>, un iframe y un elemento con shadow
  // DOM. En ellos se queda en el documento, y lo hace visible el popover.
  function getIndicatorContainer() {
    const { fullscreenElement } = document;
    const canHoldIndicator =
      fullscreenElement &&
      !fullscreenElement.matches(`${mediaSelector}, iframe`) &&
      !fullscreenElement.shadowRoot;
    return canHoldIndicator ? fullscreenElement : document.documentElement;
  }

  // La capa superior se ordena por momento de entrada: si el vídeo pasa a pantalla
  // completa después de abrir el popover, hay que reabrirlo para que quede encima.
  function mountIndicator() {
    const { element } = indicatorState;
    const container = getIndicatorContainer();
    if (element.parentNode !== container) {
      container.append(element);
    }
    if (element.matches(":popover-open")) {
      element.hidePopover();
    }
    element.showPopover();
  }

  function positionIndicator() {
    const { element, media } = indicatorState;
    if (!media?.isConnected) {
      hideIndicator();
      return;
    }
    const bounds = media.getBoundingClientRect();
    const left = Math.max(bounds.left, 0) + indicatorMargin;
    const top = Math.max(bounds.top, 0) + indicatorMargin;
    element.style.setProperty("left", `${left}px`, "important");
    element.style.setProperty("top", `${top}px`, "important");
    element.classList.toggle("speedControllerVisible", getVisibleArea(media) > 0);
  }

  function handleFullscreenChange() {
    mountIndicator();
    positionIndicator();
  }

  // Los listeners de posición solo existen mientras el indicador está a la vista.
  function trackIndicatorPosition() {
    window.addEventListener("scroll", positionIndicator, { capture: true, passive: true });
    window.addEventListener("resize", positionIndicator);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
  }

  function untrackIndicatorPosition() {
    window.removeEventListener("scroll", positionIndicator, { capture: true });
    window.removeEventListener("resize", positionIndicator);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    indicatorState.resizeObserver.disconnect();
  }

  function updateIndicatorText() {
    const speed = normalizeSpeed(indicatorState.media.playbackRate);
    indicatorState.element.textContent = `${speed.toFixed(2)}x`;
  }

  function attachIndicator(media) {
    if (indicatorState.media === media) {
      return;
    }
    indicatorState.media = media;
    indicatorState.resizeObserver.disconnect();
    indicatorState.resizeObserver.observe(media);
  }

  function showIndicator(media) {
    indicatorState.element ??= createIndicator();
    indicatorState.resizeObserver ??= new ResizeObserver(positionIndicator);
    clearTimeout(indicatorState.hideTimer);
    if (!indicatorState.isVisible) {
      indicatorState.isVisible = true;
      trackIndicatorPosition();
    }
    attachIndicator(media);
    updateIndicatorText();
    const isMounted = indicatorState.element.parentNode === getIndicatorContainer();
    if (!isMounted || !indicatorState.element.matches(":popover-open")) {
      mountIndicator();
    }
    positionIndicator();
    if (!indicatorState.isPinned) {
      indicatorState.hideTimer = setTimeout(hideIndicator, indicatorVisibleMs);
    }
  }

  function hideIndicator() {
    if (!indicatorState.isVisible) {
      return;
    }
    clearTimeout(indicatorState.hideTimer);
    indicatorState.isVisible = false;
    indicatorState.isPinned = false;
    indicatorState.media = null;
    untrackIndicatorPosition();
    indicatorState.element.classList.remove("speedControllerVisible");
    // El elemento se retira cuando acaba la transición de opacidad.
    indicatorState.hideTimer = setTimeout(() => indicatorState.element.remove(), indicatorFadeMs);
  }

  function refreshIndicator(media) {
    if (indicatorState.isVisible && indicatorState.media === media) {
      updateIndicatorText();
    }
  }

  // Atajos de teclado
  //
  // Cada acción devuelve true si ha hecho algo. Solo entonces se consume la tecla.

  function shiftSpeed(media, difference) {
    changeSpeed(media, media.playbackRate + difference);
    return true;
  }

  function resetSpeed(media) {
    changeSpeed(media, normalSpeed);
    return true;
  }

  function toggleSpeed(media) {
    const currentSpeed = normalizeSpeed(media.playbackRate);
    if (currentSpeed === normalSpeed) {
      changeSpeed(media, frameState.lastSpeed ?? normalSpeed);
    } else {
      // La velocidad actual puede venir del reproductor y no constar como última usada.
      frameState.lastSpeed = currentSpeed;
      changeSpeed(media, normalSpeed);
    }
    return true;
  }

  function seekMedia(media, seconds) {
    const { seekable } = media;
    if (seekable.length === 0) {
      return false;
    }
    // En directo la duración es infinita y el inicio del búfer no tiene por qué ser 0.
    const start = seekable.start(0);
    const end = seekable.end(seekable.length - 1);
    media.currentTime = Math.min(end, Math.max(start, media.currentTime + seconds));
    return true;
  }

  function toggleIndicator(media) {
    if (indicatorState.isVisible) {
      hideIndicator();
    } else {
      indicatorState.isPinned = true;
      showIndicator(media);
    }
    return true;
  }

  const actionHandlers = {
    speedUp: (media) => shiftSpeed(media, speedStep),
    speedDown: (media) => shiftSpeed(media, -speedStep),
    resetSpeed,
    toggleSpeed,
    rewind: (media) => seekMedia(media, -seekSeconds),
    forward: (media) => seekMedia(media, seekSeconds),
    toggleIndicator
  };

  // Al mantener la tecla pulsada, alternar o reiniciar en bucle no tiene sentido.
  const repeatableActions = new Set(["speedUp", "speedDown", "rewind", "forward"]);

  function updateShortcuts() {
    const { shortcuts } = frameState.config.settings;
    frameState.shortcutActions = new Map(
      Object.entries(shortcuts)
        .filter(([, key]) => key !== "")
        .map(([action, key]) => [key, action])
    );
  }

  function isEditable(element) {
    return (
      document.designMode === "on" ||
      element.isContentEditable === true ||
      (element instanceof Element && element.matches("input, textarea, select"))
    );
  }

  function findShortcutAction(event) {
    const hasModifier =
      event.ctrlKey || event.altKey || event.metaKey || event.getModifierState("AltGraph");
    if (hasModifier || event.isComposing) {
      return null;
    }
    return frameState.shortcutActions.get(event.key.toLowerCase()) ?? null;
  }

  function handleKeyDown(event) {
    // Se descartan las teclas simuladas por la página. El autocompletado del navegador
    // también emite eventos keydown, sin la propiedad key.
    if (!event.isTrusted || !event.key || !isActive()) {
      return;
    }
    const action = findShortcutAction(event);
    // composedPath da el elemento real aunque esté dentro de un shadow DOM abierto.
    if (!action || isEditable(event.composedPath()[0])) {
      return;
    }
    const target = selectTarget();
    if (!target) {
      return;
    }
    const isIgnoredRepeat = event.repeat && !repeatableActions.has(action);
    if (isIgnoredRepeat || actionHandlers[action](target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Configuración
  //
  // Se pide al encontrar el primer medio. Los marcos sin medios, que son la mayoría, no
  // despiertan al service worker ni escuchan el teclado.

  async function requestConfig() {
    const config = await sendToBackground({ type: "frameReady", hostname: siteHostname });
    if (!config) {
      // Permite reintentarlo con el siguiente medio.
      frameState.configRequest = null;
      return;
    }
    frameState.config = { settings: config.settings, disabled: config.disabled };
    if (!frameState.hasExplicitSpeed) {
      frameState.baseSpeed = config.speed;
      frameState.lastSpeed = config.lastSpeed;
      frameState.reportedSpeed = config.disabled ? normalSpeed : config.speed;
    }
    updateShortcuts();
    getMediaElements().forEach(startMedia);
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("pointerdown", handlePointerDown, { capture: true, passive: true });
  }

  function ensureConfig() {
    frameState.configRequest ??= requestConfig();
    return frameState.configRequest;
  }

  function applySiteChange({ disabled, speed, lastSpeed }) {
    if (!frameState.config) {
      return;
    }
    frameState.config.disabled = disabled;
    frameState.baseSpeed = speed;
    frameState.lastSpeed = lastSpeed;
    if (disabled) {
      hideIndicator();
      getMediaElements().forEach(releaseMedia);
    } else {
      getMediaElements().forEach(startMedia);
    }
    reportSpeed(disabled ? normalSpeed : speed, false);
  }

  function applySettingsChange(settings) {
    if (!frameState.config) {
      return;
    }
    frameState.config.settings = settings;
    updateShortcuts();
    for (const media of getMediaElements()) {
      if (mediaStates.get(media).isEnforced) {
        media.preservesPitch = settings.preservePitch;
      }
    }
  }

  // Detección de medios

  const observedRoots = new WeakSet();
  const pendingNodes = new Set();
  const lateHosts = new Set();
  let mutationTimer = null;
  let lateHostTimer = null;

  function registerMedia(media) {
    if (!mediaStates.has(media)) {
      mediaStates.set(media, {
        desiredSpeed: normalSpeed,
        isEnforced: false,
        isOwnChange: false,
        retryCount: 0,
        lastRetryAt: 0,
        lastInteractionAt: 0
      });
      mediaReferences.add(new WeakRef(media));
      media.addEventListener("ratechange", handleRateChange);
      media.addEventListener("loadedmetadata", handleLoadedMetadata);
      startMedia(media);
    }
    if (!frameState.config) {
      ensureConfig();
    }
  }

  function inspectHost(element) {
    if (element.shadowRoot) {
      observeRoot(element.shadowRoot);
    } else if (element.localName.includes("-")) {
      scheduleLateHost(element);
    }
  }

  // Un componente puede crear su shadow DOM después de insertarse, cuando se carga su
  // definición, y eso no genera ninguna mutación. Se comprueba una segunda vez.
  function scheduleLateHost(element) {
    lateHosts.add(element);
    lateHostTimer ??= setTimeout(() => {
      const hosts = [...lateHosts];
      lateHosts.clear();
      lateHostTimer = null;
      hosts
        .filter((host) => host.isConnected && host.shadowRoot)
        .forEach((host) => observeRoot(host.shadowRoot));
    }, lateHostDelayMs);
  }

  function scanTree(root) {
    if (root instanceof Element) {
      if (root.matches(mediaSelector)) {
        registerMedia(root);
      }
      inspectHost(root);
    }
    root.querySelectorAll(mediaSelector).forEach(registerMedia);
    root.querySelectorAll("*").forEach(inspectHost);
  }

  function processPendingNodes() {
    mutationTimer = null;
    const nodes = [...pendingNodes];
    pendingNodes.clear();
    nodes.filter((node) => node.isConnected).forEach(scanTree);
  }

  // Solo se revisan los nodos añadidos. El temporizador no se reinicia con cada mutación:
  // en una página que cambia sin parar no llegaría a dispararse nunca.
  const mutationObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          pendingNodes.add(node);
        }
      }
    }
    if (pendingNodes.size > 0) {
      mutationTimer ??= setTimeout(processPendingNodes, mutationDebounceMs);
    }
  });

  function observeRoot(root) {
    if (observedRoots.has(root)) {
      return;
    }
    observedRoots.add(root);
    mutationObserver.observe(root, { childList: true, subtree: true });
    scanTree(root);
  }

  // Mensajes

  async function getFrameState() {
    // Abrir el popup es una acción puntual del usuario: compensa un recorrido completo
    // por si se ha escapado algún shadow DOM tardío.
    scanTree(document);
    const hasMedia = getMediaElements().length > 0;
    if (hasMedia) {
      await ensureConfig();
    }
    const isSpeedKnown = frameState.config !== null || frameState.hasExplicitSpeed;
    return {
      hostname: siteHostname,
      hasMedia,
      speed: isSpeedKnown ? frameState.reportedSpeed : null
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message?.type) {
      case "getFrameState":
        getFrameState().then(sendResponse);
        // Mantiene abierto el canal hasta que se llame a sendResponse.
        return true;
      case "setSpeed":
        changeFrameSpeed(message.speed);
        break;
      case "siteChanged":
        if (message.hostname === siteHostname) {
          applySiteChange(message);
        }
        break;
      case "settingsChanged":
        applySettingsChange(message.settings);
        break;
    }
    return false;
  });

  // Al volver con el botón Atrás, la página se restaura sin recargarse y el badge, que el
  // navegador borra en cada navegación, hay que pintarlo de nuevo.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && isActive() && frameState.reportedSpeed !== normalSpeed) {
      sendToBackground({
        type: "speedChanged",
        hostname: siteHostname,
        speed: frameState.reportedSpeed,
        shouldPersist: false
      });
    }
  });

  observeRoot(document);
})();
