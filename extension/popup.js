// Popup: muestra y cambia la velocidad de la pestaña activa y las opciones de su sitio.
// Solo habla con el background; el protocolo está documentado al inicio de background.js.

const speedSlider = document.getElementById("speedSlider");
const speedOutput = document.getElementById("speedOutput");
const speedSection = document.getElementById("speedSection");
const quickButtons = [...document.querySelectorAll("#quickButtons button")];
const rememberSwitch = document.getElementById("rememberSwitch");
const disabledSwitch = document.getElementById("disabledSwitch");
const errorNotice = document.getElementById("errorNotice");

// Última respuesta de getTabState, con el tabId al que pertenece.
let tabState = null;

async function sendRequest(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (response?.error) {
    throw new Error(response.error);
  }
  return response;
}

function showError(error) {
  console.error(error);
  errorNotice.textContent = `No se ha podido completar la acción: ${error.message}`;
  errorNotice.hidden = false;
}

// Envía una petición sobre la pestaña y el sitio actuales.
async function sendSiteRequest(message) {
  errorNotice.hidden = true;
  try {
    await sendRequest({ ...message, tabId: tabState.tabId, hostname: tabState.hostname });
  } catch (error) {
    showError(error);
  }
}

function renderSpeed() {
  const { speed } = tabState;
  speedSlider.value = speed;
  speedOutput.textContent = `${speed.toFixed(2)}x`;
  for (const button of quickButtons) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.speed) === speed));
  }
}

function getMediaHint() {
  if (tabState.disabled) {
    return "La extensión no actúa en este sitio.";
  }
  return tabState.hasMedia ? "" : "Sin vídeo ni audio por ahora. Se aplicará cuando aparezca.";
}

function renderTab() {
  document.getElementById("unavailableNotice").hidden = tabState.available;
  document.getElementById("controls").inert = !tabState.available;
  if (!tabState.available) {
    return;
  }
  document.getElementById("hostname").textContent = tabState.hostname;
  document.getElementById("mediaHint").textContent = getMediaHint();
  document.getElementById("rememberHint").hidden = !tabState.useGlobalSpeed;
  speedSection.inert = tabState.disabled;
  rememberSwitch.checked = tabState.remember;
  rememberSwitch.disabled = tabState.useGlobalSpeed || tabState.disabled;
  disabledSwitch.checked = tabState.disabled;
  renderSpeed();
}

async function loadTab(tabId) {
  tabState = { ...(await sendRequest({ type: "getTabState", tabId })), tabId };
  renderTab();
}

function changeSpeed(speed, shouldPersist) {
  tabState.speed = speed;
  renderSpeed();
  return sendSiteRequest({ type: "setTabSpeed", speed, shouldPersist });
}

// Al arrastrar se aplica en vivo, pero solo se guarda al soltar.
speedSlider.addEventListener("input", () => changeSpeed(speedSlider.valueAsNumber, false));
speedSlider.addEventListener("change", () => changeSpeed(speedSlider.valueAsNumber, true));

for (const button of quickButtons) {
  button.addEventListener("click", () => changeSpeed(Number(button.dataset.speed), true));
}

rememberSwitch.addEventListener("change", () => {
  tabState.remember = rememberSwitch.checked;
  sendSiteRequest({
    type: "setRemember",
    enabled: rememberSwitch.checked,
    speed: tabState.speed
  });
});

disabledSwitch.addEventListener("change", async () => {
  await sendSiteRequest({ type: "setDisabled", enabled: disabledSwitch.checked });
  await loadTab(tabState.tabId).catch(showError);
});

document.getElementById("optionsButton").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

async function initialize() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await loadTab(activeTab.id);
}

initialize().catch(showError);
