"""Fixtures de los tests de extremo a extremo.

Cargan la extensión en un Chromium real y sirven páginas locales con medios.
"""

import io
import re
import threading
import time
import wave
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from playwright.sync_api import BrowserContext, Page, Worker, sync_playwright

extensionPath = Path(__file__).resolve().parent.parent / "extension"
sampleRate = 8000
mediaSeconds = 60
defaultTimeoutSeconds = 10


def buildSilence() -> bytes:
    """Genera un WAV mono en silencio de mediaSeconds segundos."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as waveFile:
        waveFile.setnchannels(1)
        waveFile.setsampwidth(2)
        waveFile.setframerate(sampleRate)
        waveFile.writeframes(bytes(2 * sampleRate * mediaSeconds))
    return buffer.getvalue()


class MediaServer:
    """Servidor HTTP local con contenido registrado por cada test."""

    def __init__(self) -> None:
        """Arranca el servidor en un puerto libre de 127.0.0.1."""
        self.resources: dict[str, tuple[str, bytes]] = {
            "/media.wav": ("audio/wav", buildSilence()),
            "/other.wav": ("audio/wav", buildSilence()),
        }
        mediaServer = self

        class Handler(BaseHTTPRequestHandler):
            """Sirve los recursos registrados, con soporte de rangos."""

            def do_GET(self) -> None:
                """Responde con el recurso, completo o parcial, o con un 404."""
                if self.path not in mediaServer.resources:
                    self.send_error(404)
                    return
                contentType, body = mediaServer.resources[self.path]
                # Sin rangos, Chromium no permite saltar a otra posición del medio.
                match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
                start = int(match[1]) if match else 0
                end = int(match[2]) if match and match[2] else len(body) - 1
                self.send_response(206 if match else 200)
                self.send_header("Content-Type", contentType)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(end - start + 1))
                if match:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{len(body)}")
                self.end_headers()
                try:
                    self.wfile.write(body[start : end + 1])
                except ConnectionError:
                    # El navegador cancela descargas al cerrar o navegar.
                    self.close_connection = True

            def log_message(self, *args: Any) -> None:
                """Evita que cada petición ensucie la salida de pytest."""

        self.httpServer = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self.httpServer.server_port}"
        # Mismo servidor con otro hostname: para la extensión es otro sitio.
        self.otherOrigin = f"http://localhost:{self.httpServer.server_port}"
        threading.Thread(target=self.httpServer.serve_forever, daemon=True).start()

    def addPage(self, path: str, body: str) -> str:
        """Registra una página HTML y devuelve su URL."""
        html = f"<!DOCTYPE html><meta charset='utf-8'><title>Test</title>{body}"
        self.resources[path] = ("text/html", html.encode())
        return self.origin + path

    def close(self) -> None:
        """Detiene el servidor."""
        self.httpServer.shutdown()
        self.httpServer.server_close()


def waitUntil(
    condition: Callable[[], Any], timeoutSeconds: float = defaultTimeoutSeconds
) -> Any:
    """Espera a que la condición devuelva un valor verdadero.

    Raises:
        AssertionError: Si se agota el tiempo.
    """
    deadline = time.monotonic() + timeoutSeconds
    while time.monotonic() < deadline:
        result = condition()
        if result:
            return result
        time.sleep(0.05)
    raise AssertionError("La condición no se ha cumplido a tiempo")


class ExtensionBrowser:
    """Acceso a la extensión cargada: páginas, popup, opciones, badge y almacenamiento."""

    def __init__(self, context: BrowserContext) -> None:
        """Espera a que el service worker esté disponible."""
        self.context = context
        self.worker: Worker = (
            context.service_workers[0]
            if context.service_workers
            else context.wait_for_event("serviceworker")
        )
        self.baseUrl = self.worker.url.removesuffix("background.js")

    def openPage(self, url: str) -> tuple[Page, int]:
        """Abre una página y devuelve también su tabId."""
        page = self.context.new_page()
        page.goto(url)
        tabId = self.worker.evaluate(
            "async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id"
        )
        return page, tabId

    def waitForFrames(self, tabId: int, count: int = 1) -> None:
        """Espera a que los marcos con medios hayan pedido su configuración."""
        waitUntil(
            lambda: self.worker.evaluate(
                "async (tabId) => Object.keys(await loadTrackedFrames(tabId)).length", tabId
            )
            >= count
        )
        # La respuesta al content script sale justo después de registrar el marco.
        self.context.pages[-1].wait_for_timeout(150)

    def openReadyPage(self, url: str, frameCount: int = 1) -> tuple[Page, int]:
        """Abre una página y espera a que los atajos estén operativos."""
        page, tabId = self.openPage(url)
        self.waitForFrames(tabId, frameCount)
        return page, tabId

    def openPopup(self, tabId: int) -> Page:
        """Abre popup.html en una pestaña haciéndole creer que la activa es tabId."""
        popup = self.context.new_page()
        popup.add_init_script(f"chrome.tabs.query = async () => [{{ id: {tabId} }}];")
        popup.goto(self.baseUrl + "popup.html")
        return popup

    def openOptions(self) -> Page:
        """Abre la página de opciones con los ajustes ya cargados."""
        options = self.context.new_page()
        options.goto(self.baseUrl + "options.html")
        waitUntil(lambda: options.evaluate("() => settings !== null"))
        return options

    def getBadge(self, tabId: int) -> str:
        """Devuelve el texto del badge de la pestaña."""
        return self.worker.evaluate("(tabId) => chrome.action.getBadgeText({ tabId })", tabId)

    def getStorage(self) -> dict[str, Any]:
        """Devuelve todo el contenido de storage.local."""
        return self.worker.evaluate("() => chrome.storage.local.get(null)")


@pytest.fixture(scope="session")
def mediaServer() -> Iterator[MediaServer]:
    """Servidor de las páginas de prueba."""
    server = MediaServer()
    yield server
    server.close()


@pytest.fixture
def extensionBrowser(tmp_path: Path) -> Iterator[ExtensionBrowser]:
    """Chromium con la extensión cargada y un perfil nuevo."""
    with sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            str(tmp_path / "profile"),
            channel="chromium",
            headless=True,
            args=[
                f"--disable-extensions-except={extensionPath}",
                f"--load-extension={extensionPath}",
                "--autoplay-policy=no-user-gesture-required",
            ],
        )
        yield ExtensionBrowser(context)
        context.close()
