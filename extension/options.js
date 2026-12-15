// Página de opciones. Cada cambio se guarda al momento a través del background, que
// valida los ajustes y los reparte a las pestañas abiertas.

const actionNames = {
  speedUp: "Acelerar 0.25x",
  speedDown: "Frenar 0.25x",
  resetSpeed: "Volver a 1x",
  toggleSpeed: "Alternar entre 1x y la última velocidad",
  rewind: "Retroceder 10 s",
  forward: "Avanzar 10 s",
  toggleIndicator: "Mostrar u ocultar el indicador"
};

const clearingKeys = ["Backspace", "Delete"];

const preservePitchSwitch = document.getElementById("preservePitchSwitch");
const globalSpeedSwitch = document.getElementById("globalSpeedSwitch");
const statusMessage = document.getElementById("statusMessage");
const shortcutInputs = new Map();

let settings = null;

function showStatus(text, isError = false) {
  statusMessage.textContent = text;
  statusMessage.classList.toggle("error", isError);
}

async function sendRequest(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (response?.error) {
    throw new Error(response.error);
  }
  return response;
}

function renderSettings() {
  for (const [action, input] of shortcutInputs) {
    input.value = settings.shortcuts[action].toUpperCase();
  }
  preservePitchSwitch.checked = settings.preservePitch;
  globalSpeedSwitch.checked = settings.useGlobalSpeed;
}

// Envía la petición y pinta los ajustes resultantes. Si falla, se repintan los anteriores
// para que la página no muestre algo que no se ha guardado.
async function updateSettings(message, successText) {
  try {
    settings = await sendRequest(message);
    showStatus(successText);
  } catch (error) {
    console.error(error);
    showStatus(`No se ha podido guardar: ${error.message}`, true);
  }
  if (settings) {
    renderSettings();
  }
}

function saveChanges(changes) {
  return updateSettings({ type: "saveSettings", settings: { ...settings, ...changes } }, "Guardado");
}

function assignShortcut(action, key) {
  const conflictingAction = Object.keys(settings.shortcuts).find(
    (otherAction) => otherAction !== action && key !== "" && settings.shortcuts[otherAction] === key
  );
  if (conflictingAction) {
    showStatus(`La tecla ${key.toUpperCase()} ya se usa en "${actionNames[conflictingAction]}"`, true);
    return;
  }
  saveChanges({ shortcuts: { ...settings.shortcuts, [action]: key } });
}

function handleShortcutKeyDown(event, action) {
  // Las combinaciones y el tabulador conservan su función en el navegador.
  if (event.ctrlKey || event.altKey || event.metaKey || event.key === "Tab" || !settings) {
    return;
  }
  if (clearingKeys.includes(event.key)) {
    event.preventDefault();
    assignShortcut(action, "");
  } else if (event.key.length === 1 && event.key.trim() !== "") {
    event.preventDefault();
    assignShortcut(action, event.key.toLowerCase());
  }
}

function createShortcutRow([action, name]) {
  const template = document.getElementById("shortcutTemplate");
  const row = template.content.cloneNode(true);
  const input = row.querySelector(".shortcutInput");
  row.querySelector(".shortcutName").textContent = name;
  input.placeholder = "Sin atajo";
  input.dataset.action = action;
  input.addEventListener("keydown", (event) => handleShortcutKeyDown(event, action));
  shortcutInputs.set(action, input);
  return row;
}

preservePitchSwitch.addEventListener("change", () => {
  saveChanges({ preservePitch: preservePitchSwitch.checked });
});

globalSpeedSwitch.addEventListener("change", () => {
  saveChanges({ useGlobalSpeed: globalSpeedSwitch.checked });
});

document.getElementById("resetButton").addEventListener("click", () => {
  updateSettings({ type: "resetSettings" }, "Valores por defecto restablecidos");
});

document
  .getElementById("shortcutList")
  .append(...Object.entries(actionNames).map(createShortcutRow));
updateSettings({ type: "getSettings" }, "");
