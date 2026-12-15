"""Tests de extremo a extremo de speedController sobre Chromium."""

import json

import pytest
from conftest import ExtensionBrowser, MediaServer, extensionPath, waitUntil
from playwright.sync_api import Frame, Page

videoHtml = "<video id=v src=/media.wav style='width:400px;height:200px;display:block'></video>"
indicatorSelector = ".speedControllerIndicator"


def getRate(page: Page | Frame, selector: str = "#v") -> float:
    """Devuelve playbackRate del medio indicado."""
    return page.locator(selector).evaluate("(media) => media.playbackRate")


def waitForRate(page: Page | Frame, speed: float, selector: str = "#v") -> None:
    """Espera a que el medio alcance la velocidad."""
    waitUntil(lambda: getRate(page, selector) == pytest.approx(speed))


def pressKeys(page: Page, keys: str) -> None:
    """Pulsa una secuencia de teclas."""
    for key in keys:
        page.keyboard.press(key)


def recordKeys(page: Page) -> None:
    """Guarda en window.pageKeys las teclas que llegan a la página sin consumir."""
    page.evaluate(
        """() => {
          window.pageKeys = [];
          document.addEventListener("keydown", (event) => {
            if (!event.defaultPrevented) window.pageKeys.push(event.key);
          });
        }"""
    )


def testManifestRequestsMinimalPermissions() -> None:
    """El manifest solo pide storage."""
    manifest = json.loads((extensionPath / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["permissions"] == ["storage"]
    assert "host_permissions" not in manifest


def testSpeedShortcuts(extensionBrowser: ExtensionBrowser, mediaServer: MediaServer) -> None:
    """D, S, R y G cambian la velocidad, el badge y el indicador."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/keys.html", videoHtml))
    recordKeys(page)
    pressKeys(page, "dd")
    assert getRate(page) == 1.5
    assert page.locator(indicatorSelector).inner_text() == "1.50x"
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "1.5")
    pressKeys(page, "S")
    assert getRate(page) == 1.25
    pressKeys(page, "g")
    assert getRate(page) == 1
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "")
    pressKeys(page, "g")
    assert getRate(page) == 1.25
    pressKeys(page, "r")
    assert getRate(page) == 1
    assert page.evaluate("() => window.pageKeys") == []


def testSpeedIsClamped(extensionBrowser: ExtensionBrowser, mediaServer: MediaServer) -> None:
    """Los atajos no pasan de 16x ni bajan de 0.1x."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/clamp.html", videoHtml))
    pressKeys(page, "d" * 65)
    assert getRate(page) == 16
    pressKeys(page, "r" + "s" * 6)
    assert getRate(page) == pytest.approx(0.1)


def testSeekShortcuts(extensionBrowser: ExtensionBrowser, mediaServer: MediaServer) -> None:
    """Z y X saltan 10 segundos sin salirse del medio."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/seek.html", videoHtml))
    waitUntil(lambda: page.evaluate("() => v.readyState >= 1"))

    def getTime() -> float:
        return page.evaluate("() => v.currentTime")

    pressKeys(page, "xx")
    assert getTime() == pytest.approx(20, abs=0.1)
    pressKeys(page, "z")
    assert getTime() == pytest.approx(10, abs=0.1)
    pressKeys(page, "zz")
    assert getTime() == 0


@pytest.mark.parametrize(
    "fieldHtml",
    [
        "<input id=f>",
        "<textarea id=f></textarea>",
        "<select id=f><option>d</select>",
        "<div id=f contenteditable><b>texto</b></div>",
    ],
)
def testShortcutsIgnoreEditableFields(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer, fieldHtml: str
) -> None:
    """Escribir en un campo no cambia la velocidad ni consume la tecla."""
    url = mediaServer.addPage("/fields.html", videoHtml + fieldHtml)
    page, _ = extensionBrowser.openReadyPage(url)
    recordKeys(page)
    page.locator("#f").focus()
    pressKeys(page, "d")
    assert getRate(page) == 1
    assert page.evaluate("() => window.pageKeys") == ["d"]


def testShortcutsIgnoreFieldInsideShadowDom(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """También se respeta un campo alojado en un shadow DOM."""
    url = mediaServer.addPage(
        "/shadowField.html",
        videoHtml + "<div id=host></div><script>"
        "host.attachShadow({mode:'open'}).innerHTML = '<input id=f>';</script>",
    )
    page, _ = extensionBrowser.openReadyPage(url)
    page.locator("#f").focus()
    pressKeys(page, "d")
    assert getRate(page) == 1
    assert page.locator("#f").input_value() == "d"


@pytest.mark.parametrize("modifier", ["Control", "Alt", "Meta"])
def testShortcutsIgnoreModifiers(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer, modifier: str
) -> None:
    """Con una tecla modificadora el atajo no se dispara."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/mods.html", videoHtml))
    page.keyboard.press(f"{modifier}+x")
    page.keyboard.press(f"{modifier}+g")
    page.keyboard.down(modifier)
    page.keyboard.press("v")
    page.keyboard.up(modifier)
    assert page.locator(indicatorSelector).count() == 0
    assert page.evaluate("() => v.currentTime") == 0


def testKeyIsNotConsumedWithoutVisibleMedia(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Si el único medio está oculto, la tecla llega a la página."""
    url = mediaServer.addPage("/hidden.html", "<audio id=v src=/media.wav></audio>")
    page, _ = extensionBrowser.openReadyPage(url)
    recordKeys(page)
    pressKeys(page, "d")
    assert getRate(page) == 1
    assert page.evaluate("() => window.pageKeys") == ["d"]


def testTargetSelection(extensionBrowser: ExtensionBrowser, mediaServer: MediaServer) -> None:
    """Gana el que se reproduce; después, el último pulsado y el más grande."""
    url = mediaServer.addPage(
        "/target.html",
        """<style>video { display: block; background: #ccc }</style>
        <video id=small src=/media.wav loop style="width:200px;height:100px"></video>
        <video id=large src=/media.wav loop style="width:500px;height:250px"></video>""",
    )
    page, _ = extensionBrowser.openReadyPage(url)

    def getRates() -> tuple[float, float]:
        return getRate(page, "#small"), getRate(page, "#large")

    pressKeys(page, "d")
    assert getRates() == (1, 1.25)
    page.evaluate("() => small.play()")
    pressKeys(page, "d")
    assert getRates() == (1.25, 1.25)
    page.evaluate("() => large.play()")
    pressKeys(page, "d")
    assert getRates() == (1.25, 1.5)
    page.locator("#small").click()
    pressKeys(page, "d")
    assert getRates() == (1.5, 1.5)
    page.locator("#large").evaluate("(media) => { media.tabIndex = 0; media.focus(); }")
    pressKeys(page, "d")
    assert getRates() == (1.5, 1.75)


def testRememberedSpeedAppliesToNewMedia(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """La velocidad del sitio se aplica al recargar, a medios dinámicos y a otro src."""
    url = mediaServer.addPage("/remember.html", videoHtml)
    page, tabId = extensionBrowser.openReadyPage(url)
    pressKeys(page, "dd")
    waitUntil(lambda: extensionBrowser.getStorage().get("sites"))

    page.reload()
    waitForRate(page, 1.5)
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "1.5")

    page.evaluate(
        """() => {
          const wrapper = document.createElement("section");
          wrapper.innerHTML = "<audio id=late controls src=/media.wav></audio>";
          document.body.append(wrapper);
        }"""
    )
    waitForRate(page, 1.5, "#late")

    page.evaluate("() => { v.src = '/other.wav'; }")
    waitUntil(lambda: page.evaluate("() => v.readyState >= 1"))
    waitForRate(page, 1.5)

    otherPage, _ = extensionBrowser.openReadyPage(
        url.replace(mediaServer.origin, mediaServer.otherOrigin)
    )
    assert getRate(otherPage) == 1


def testShadowDomIsDetected(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Se controlan medios en shadow DOM inicial, anidado y creado más tarde."""
    url = mediaServer.addPage(
        "/shadow.html",
        """<div id=host></div><late-player></late-player><script>
        const outer = host.attachShadow({ mode: "open" });
        outer.innerHTML = "<div id=inner></div>";
        outer.getElementById("inner").attachShadow({ mode: "open" }).innerHTML =
          "<video id=nested src=/media.wav></video>";
        setTimeout(() => customElements.define("late-player", class extends HTMLElement {
          connectedCallback() {
            this.attachShadow({ mode: "open" }).innerHTML = "<video id=lazy src=/media.wav></video>";
          }
        }), 800);
        </script>""",
    )
    page, tabId = extensionBrowser.openReadyPage(url)
    popup = extensionBrowser.openPopup(tabId)
    popup.get_by_role("button", name="2x", exact=True).click()
    waitForRate(page, 2, "#nested")
    waitForRate(page, 2, "#lazy")


def testIframesAreControlled(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """El popup llega a iframes de otro origen y a srcdoc, y los atajos al que tiene el foco."""
    mediaServer.addPage("/frame.html", videoHtml)
    url = mediaServer.addPage(
        "/iframes.html",
        f"""<iframe src="{mediaServer.otherOrigin}/frame.html"></iframe>
        <iframe srcdoc="<video id=v src={mediaServer.origin}/media.wav></video>"></iframe>""",
    )
    page, tabId = extensionBrowser.openReadyPage(url, frameCount=2)
    crossFrame, inlineFrame = page.frames[1:]
    popup = extensionBrowser.openPopup(tabId)
    popup.get_by_role("button", name="1.5x", exact=True).click()
    waitForRate(crossFrame, 1.5)
    waitForRate(inlineFrame, 1.5)

    page.bring_to_front()
    crossFrame.locator("#v").click()
    pressKeys(page, "d")
    waitForRate(crossFrame, 1.75)
    assert getRate(inlineFrame) == 1.5
    # Se guarda con el sitio de la pestaña, no con el del iframe.
    waitUntil(lambda: extensionBrowser.getStorage()["sites"]["127.0.0.1"]["speed"] == 1.75)
    assert "localhost" not in extensionBrowser.getStorage()["sites"]


def testOccasionalPlayerResetIsReverted(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Si el reproductor cambia la velocidad una vez, se reaplica la elegida."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/reset.html", videoHtml))
    pressKeys(page, "dd")
    page.wait_for_timeout(100)
    page.evaluate("() => { v.playbackRate = 1; }")
    waitForRate(page, 1.5)


def testRetriesAreLimited(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Ante un reproductor que fuerza siempre su velocidad, la extensión acaba cediendo."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/fight.html", videoHtml))
    page.evaluate(
        """() => {
          window.forcedCount = 0;
          v.addEventListener("ratechange", () => {
            if (v.playbackRate !== 1) { window.forcedCount += 1; v.playbackRate = 1; }
          });
        }"""
    )
    pressKeys(page, "d")
    page.wait_for_timeout(1000)
    forcedCount = page.evaluate("() => window.forcedCount")
    assert 1 <= forcedCount <= 6
    page.wait_for_timeout(500)
    assert page.evaluate("() => window.forcedCount") == forcedCount
    assert getRate(page) == 1
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "")


def testNativeSpeedMenuWorksAtNormalSpeed(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """A 1x no se pelea con el menú del reproductor: se refleja y se parte de ahí."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/native.html", videoHtml))
    page.evaluate("() => { v.playbackRate = 1.75; }")
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "1.75")
    assert getRate(page) == 1.75
    assert "sites" not in extensionBrowser.getStorage()
    pressKeys(page, "d")
    assert getRate(page) == 2


def testIndicatorFadesAndCanBePinned(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """El indicador aparece en la esquina del vídeo, se retira solo y V lo deja fijo."""
    body = f"<div style='padding:60px 0 0 80px'>{videoHtml}</div>"
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/indicator.html", body))
    indicator = page.locator(indicatorSelector)
    pressKeys(page, "d")
    videoBox = page.locator("#v").bounding_box()
    indicatorBox = indicator.bounding_box()
    assert indicatorBox["x"] == pytest.approx(videoBox["x"] + 8)
    assert indicatorBox["y"] == pytest.approx(videoBox["y"] + 8)
    assert indicator.evaluate("(element) => getComputedStyle(element).pointerEvents") == "none"
    indicator.wait_for(state="detached", timeout=4000)

    pressKeys(page, "v")
    page.wait_for_timeout(2800)
    assert indicator.is_visible()
    pressKeys(page, "v")
    indicator.wait_for(state="detached", timeout=1000)


@pytest.mark.parametrize(
    ("fullscreenId", "parentTag"), [("player", "DIV"), ("v", "HTML")]
)
def testIndicatorInFullscreen(
    extensionBrowser: ExtensionBrowser,
    mediaServer: MediaServer,
    fullscreenId: str,
    parentTag: str,
) -> None:
    """Se pinta en pantalla completa tanto en un contenedor como en el propio vídeo."""
    body = f"<div id=player style='background:#fff'>{videoHtml}</div>"
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/fullscreen.html", body))
    page.locator("#v").click()
    page.evaluate("(id) => document.getElementById(id).requestFullscreen()", fullscreenId)
    waitUntil(lambda: page.evaluate("() => document.fullscreenElement !== null"))
    beforeImage = page.screenshot(clip={"x": 0, "y": 0, "width": 120, "height": 60})
    pressKeys(page, "v")
    page.wait_for_timeout(400)
    parent = page.locator(indicatorSelector).evaluate("(element) => element.parentNode.tagName")
    assert parent == parentTag
    # Estar en el DOM no garantiza que se vea por encima del elemento ampliado.
    afterImage = page.screenshot(clip={"x": 0, "y": 0, "width": 120, "height": 60})
    assert beforeImage != afterImage


def testPopupControls(extensionBrowser: ExtensionBrowser, mediaServer: MediaServer) -> None:
    """Slider, botones rápidos y los interruptores de memoria y desactivación."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/popup.html", videoHtml))
    popup = extensionBrowser.openPopup(tabId)
    popup.locator("#hostname", has_text="127.0.0.1").wait_for()
    popup.locator("#speedSlider").fill("2.35")
    waitForRate(page, 2.35)
    assert popup.locator("#speedOutput").inner_text() == "2.35x"

    for speed in ("0.5", "1", "1.25", "1.5", "2", "3", "4"):
        popup.get_by_role("button", name=f"{speed}x", exact=True).click()
        waitForRate(page, float(speed))
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "4")
    waitUntil(lambda: extensionBrowser.getStorage()["sites"]["127.0.0.1"]["speed"] == 4)

    popup.locator("#rememberSwitch").uncheck()
    waitUntil(lambda: not extensionBrowser.getStorage()["sites"]["127.0.0.1"]["remember"])
    assert extensionBrowser.getStorage()["sites"]["127.0.0.1"]["speed"] == 1
    assert getRate(page) == 4
    popup.locator("#rememberSwitch").check()
    waitUntil(lambda: extensionBrowser.getStorage()["sites"]["127.0.0.1"]["speed"] == 4)

    popup.locator("#disabledSwitch").check()
    waitForRate(page, 1)
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "")
    page.bring_to_front()
    pressKeys(page, "d")
    assert getRate(page) == 1
    popup.locator("#disabledSwitch").uncheck()
    waitForRate(page, 4)
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "4")


def testSpeedIsForgottenWithoutRemember(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Sin memoria, recargar vuelve a 1x y el badge se limpia."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/forget.html", videoHtml))
    popup = extensionBrowser.openPopup(tabId)
    popup.locator("#rememberSwitch").uncheck()
    waitUntil(lambda: extensionBrowser.getStorage().get("sites"))
    page.bring_to_front()
    pressKeys(page, "dd")
    waitUntil(lambda: extensionBrowser.getBadge(tabId) == "1.5")
    page.reload()
    page.wait_for_timeout(500)
    assert getRate(page) == 1
    assert extensionBrowser.getBadge(tabId) == ""


def testPopupOnUnavailablePage(extensionBrowser: ExtensionBrowser) -> None:
    """En una página sin content script se avisa y se bloquean los controles."""
    _, tabId = extensionBrowser.openPage("about:version")
    popup = extensionBrowser.openPopup(tabId)
    popup.locator("#unavailableNotice").wait_for()
    assert popup.locator("#controls").evaluate("(element) => element.inert")


def testOptionsChangeShortcuts(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Las teclas se cambian en caliente, sin duplicados, y se pueden restablecer."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/options.html", videoHtml))
    options = extensionBrowser.openOptions()
    speedUpInput = options.locator("[data-action=speedUp]")
    speedUpInput.press("s")
    options.locator("#statusMessage.error", has_text="ya se usa").wait_for()
    assert speedUpInput.input_value() == "D"

    speedUpInput.press("+")
    options.locator("#statusMessage", has_text="Guardado").wait_for()
    options.locator("[data-action=speedDown]").press("Delete")
    waitUntil(lambda: extensionBrowser.getStorage()["settings"]["shortcuts"]["speedDown"] == "")
    page.wait_for_timeout(100)
    page.bring_to_front()
    pressKeys(page, "ds+")
    assert getRate(page) == 1.25

    options.locator("#resetButton").click()
    waitUntil(lambda: speedUpInput.input_value() == "D")
    page.bring_to_front()
    pressKeys(page, "d")
    assert getRate(page) == 1.5


def testPreservePitchOption(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """La corrección de tono está activa por defecto y se puede quitar."""
    page, _ = extensionBrowser.openReadyPage(mediaServer.addPage("/pitch.html", videoHtml))
    pressKeys(page, "d")
    assert page.evaluate("() => v.preservesPitch")
    options = extensionBrowser.openOptions()
    options.locator("#preservePitchSwitch").uncheck()
    waitUntil(lambda: not page.evaluate("() => v.preservesPitch"))


def testGlobalSpeedIsSharedBetweenSites(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Con la opción global, otro sitio arranca con la misma velocidad."""
    options = extensionBrowser.openOptions()
    options.locator("#globalSpeedSwitch").check()
    options.locator("#statusMessage", has_text="Guardado").wait_for()
    url = mediaServer.addPage("/global.html", videoHtml)
    page, _ = extensionBrowser.openReadyPage(url)
    pressKeys(page, "ddd")
    waitUntil(lambda: extensionBrowser.getStorage().get("globalSpeed", {}).get("speed") == 1.75)
    otherPage, _ = extensionBrowser.openPage(
        url.replace(mediaServer.origin, mediaServer.otherOrigin)
    )
    waitForRate(otherPage, 1.75)
    assert "sites" not in extensionBrowser.getStorage()


def testTabStateIsRemovedOnClose(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Al cerrar la pestaña no queda estado suyo en storage.session."""
    page, tabId = extensionBrowser.openReadyPage(mediaServer.addPage("/close.html", videoHtml))
    page.close()
    waitUntil(
        lambda: extensionBrowser.worker.evaluate(
            "async (key) => !(key in await chrome.storage.session.get(null))", f"tab:{tabId}"
        )
    )


def testIdlePageDoesNotContactBackground(
    extensionBrowser: ExtensionBrowser, mediaServer: MediaServer
) -> None:
    """Una página sin medios no pide configuración ni guarda estado."""
    page, tabId = extensionBrowser.openPage(mediaServer.addPage("/idle.html", "<p>Texto</p>"))
    page.evaluate("() => document.body.append(document.createElement('div'))")
    page.wait_for_timeout(500)
    frames = extensionBrowser.worker.evaluate("(tabId) => loadTrackedFrames(tabId)", tabId)
    assert frames == {}
