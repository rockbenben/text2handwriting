"""After npm run build, run with Python Playwright and installed Chromium.

Pass --chrome PATH to use a system Chrome instead of Playwright's Chromium.
"""

import argparse
import base64
import io
import json
import re
from statistics import median
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


TEXT_KEY = "text2handwriting_text_v1"


class StaticHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        if self.path == getattr(self.server, "html_fallback_path", None):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            return io.BytesIO(b"<!doctype html><title>Hosting fallback</title>")
        worker = getattr(self.server, "replacement_worker", None)
        if worker is not None and self.path == "/sw.js":
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.end_headers()
            return io.BytesIO(worker)
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        if path.split("?", 1)[0].startswith("/handwriting/"):
            path = path[len("/handwriting"):]
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def saved_text(page):
    return page.evaluate("(key) => localStorage.getItem(key)", TEXT_KEY)


def editor(context, url):
    page = context.new_page()
    page.goto(url)
    expect(page.locator("textarea")).to_be_visible()
    return page


def open_paper_inspector(page):
    if not page.locator("#inspector-drawer").is_visible():
        page.get_by_role("button", name="Customize", exact=True).click()
    page.get_by_role("tab", name="Paper", exact=True).click()


def set_standard_quality(page):
    page.get_by_role("button", name="Export", exact=True).click()
    quality = page.get_by_role("combobox", name="Quality")
    quality.select_option("1")
    quality.press("Escape")


def studio_first_screen_and_flows(context, origin):
    context.set_default_navigation_timeout(15_000)
    page = context.new_page()
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(origin)
    expect(page.locator("textarea")).to_be_visible()
    page.evaluate("async () => { await document.fonts.ready; }")

    metrics = page.evaluate("""() => {
      const visible = (el) => {
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const controls = [...document.querySelectorAll('button, select, a, textarea, input, summary')].filter(visible);
      const disabled = controls.filter(el => el.disabled);
      const wrapper = document.querySelector('.paper-canvas-wrapper');
      const zoomPct = wrapper ? Math.round((wrapper.getBoundingClientRect().width / 1200) * 100) : 0;
      return {
        controlCount: controls.length,
        disabledCount: disabled.length,
        zoomPct,
        labels: controls.map(el => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim()),
      };
    }""")
    print(f"  1280x720 first-screen: {metrics['controlCount']} controls, "
          f"{metrics['disabledCount']} disabled, paper zoom {metrics['zoomPct']}%", flush=True)
    assert metrics["controlCount"] <= 15, f"Too many first-screen controls: {metrics}"
    assert metrics["disabledCount"] == 0, f"Disabled resting buttons present: {metrics}"
    assert metrics["zoomPct"] >= 37, f"Paper zoom too small: {metrics['zoomPct']}%"

    # 1-click Clear with Undo toast (no native blocking confirm)
    textarea = page.locator("textarea")
    textarea.fill("Hello handwritten world")
    marked = draw_mark(page)
    page.get_by_role("button", name="Clear", exact=True).click()
    expect(textarea).to_have_value("")
    expect(page.get_by_role("button", name="Undo", exact=True)).to_be_visible()
    page.get_by_role("button", name="Undo", exact=True).click()
    expect(textarea).to_have_value("Hello handwritten world")
    assert page.locator(".doodle-canvas").evaluate("el => el.toDataURL()") == marked

    # Switching Look pills NEVER overwrites user text
    for look in ("Grid", "Photo", "Letter", "Notes"):
        page.get_by_role("button", name=look, exact=True).click()
        expect(textarea).to_have_value("Hello handwritten world")

    # All 6 presets (including Reflection and English Four-line Book) are available in Inspector -> Presets
    page.get_by_role("button", name="Customize", exact=True).click()
    expect(page.locator("#inspector-drawer")).to_be_visible()
    page.get_by_role("tab", name="Presets", exact=True).click()
    expect(page.locator(".preset-card-btn")).to_have_count(6)
    page.get_by_role("button", name="Apply preset: English Four-line Book").click()
    expect(textarea).to_have_value("Hello handwritten world")
    page.get_by_role("button", name="Apply preset: Self-criticism / Reflection").click()
    expect(textarea).to_have_value("Hello handwritten world")

    # Pressing Escape inside Export menu closes only the menu, NOT the open Inspector drawer
    export_toggle = page.get_by_role("button", name="Export", exact=True)
    export_toggle.click()
    expect(page.locator("#export-options")).to_be_visible()
    export_toggle.press("Escape")
    expect(page.locator("#export-options")).to_be_hidden()
    expect(page.locator("#inspector-drawer")).to_be_visible()

    # Closing the drawer while a margin slider is focused clears temporary margin guides
    page.get_by_role("tab", name="Paper", exact=True).click()
    page.get_by_role("button", name="Notes", exact=True).click()
    baseline_canvas = page.locator(".preview-canvas").evaluate("el => el.toDataURL()")
    left_margin = page.get_by_role("slider", name="Left writing margin", exact=True)
    left_margin.focus()
    with_guides_canvas = page.locator(".preview-canvas").evaluate("el => el.toDataURL()")
    assert with_guides_canvas != baseline_canvas, "Focusing margin slider did not show temporary margin guides"
    left_margin.press("Escape")
    expect(page.locator("#inspector-drawer")).to_be_hidden()
    after_close_canvas = page.locator(".preview-canvas").evaluate("el => el.toDataURL()")
    assert after_close_canvas == baseline_canvas, "Temporary margin guides remained stuck after closing drawer"

    # Contextual selection actions swap in-place inside the fixed footer (0px textarea layout shift)
    expect(page.locator(".selection-popover")).to_be_hidden()
    rect_before = textarea.bounding_box()
    textarea.evaluate("""el => { el.focus(); el.setSelectionRange(6, 17); el.dispatchEvent(new Event('select', { bubbles: true })); }""")
    expect(page.locator(".selection-popover")).to_be_visible()
    rect_after = textarea.bounding_box()
    assert rect_before == rect_after, (
        f"Selection bar shifted textarea: {rect_before} -> {rect_after}"
    )
    page.get_by_role("button", name="Strike", exact=True).click()
    expect(textarea).to_have_value("Hello ~~handwritten~~ world")
    expect(page.locator(".selection-popover")).to_be_hidden()

    # Clicking outside the writing pane dismisses the selection toolbar cleanly
    textarea.evaluate("""el => { el.focus(); el.setSelectionRange(0, 5); el.dispatchEvent(new Event('select', { bubbles: true })); }""")
    expect(page.locator(".selection-popover")).to_be_visible()
    page.get_by_role("button", name="Notes", exact=True).click()
    expect(page.locator(".selection-popover")).to_be_hidden()

    # 1-click primary PNG export without dropdown
    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    assert output.value.suggested_filename.endswith(".png")


def studio_layout_stability(context, origin):
    page = context.new_page()
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(origin)
    expect(page.locator("textarea")).to_be_visible()
    page.evaluate("async () => { await document.fonts.ready; }")

    # a) Manual zoom stays intact on Pen toggle, hint overlay causes 0px canvas shift,
    # and drawing the first stroke does not shift the right-anchored Pen button.
    zoom_trigger = page.locator(".dock-zoom-trigger")
    zoom_trigger.click()
    page.get_by_role("button", name="Zoom in", exact=True).click()
    zoom_trigger.press("Escape")
    manual_zoom = zoom_trigger.inner_text()

    container = page.locator(".preview-canvas-container")
    container_before = container.bounding_box()
    pen = page.get_by_role("button", name="Pen (draw arrows/diagrams on the paper)")
    pen.click()
    expect(page.locator(".doodle-session-hint")).to_be_visible()
    container_after = container.bounding_box()
    assert container_after["y"] == container_before["y"] and container_after["height"] == container_before["height"], (
        f"Pen hint shifted preview container: {container_before} -> {container_after}"
    )
    assert zoom_trigger.inner_text() == manual_zoom, (
        f"Pen toggle reset manual zoom: {manual_zoom} -> {zoom_trigger.inner_text()}"
    )

    pen_before = pen.bounding_box()
    page.locator(".doodle-canvas").click(position={"x": 48, "y": 55})
    expect(page.get_by_role("button", name="Clear drawings on this page")).to_be_visible()
    pen_after = pen.bounding_box()
    assert pen_after == pen_before, f"First stroke shifted Pen button: {pen_before} -> {pen_after}"

    # b) Opening Customize does not shift or resize the left writing textarea or reset manual zoom.
    textarea = page.locator("textarea")
    textarea_before = textarea.bounding_box()
    page.get_by_role("button", name="Customize", exact=True).click()
    expect(page.locator("#inspector-drawer")).to_be_visible()
    textarea_after = textarea.bounding_box()
    assert textarea_after == textarea_before, (
        f"Opening Customize shifted textarea: {textarea_before} -> {textarea_after}"
    )
    assert zoom_trigger.inner_text() == manual_zoom, (
        f"Opening Customize reset manual zoom: {manual_zoom} -> {zoom_trigger.inner_text()}"
    )

    # c) Toggling between non-recommended and recommended font size does not shift the slider vertically.
    font_slider = page.get_by_role("slider", name="Base font size", exact=True)
    chip = page.locator(".inline-chip")
    if not chip.is_visible():
        font_slider.press("ArrowRight")
        expect(chip).to_be_visible()
    slider_with_chip = font_slider.bounding_box()
    chip.click()
    expect(chip).to_be_hidden()
    slider_without_chip = font_slider.bounding_box()
    assert slider_without_chip["y"] == slider_with_chip["y"], (
        f"Recommended chip shifted font-size slider: {slider_with_chip} -> {slider_without_chip}"
    )

    # d) Clicking annotation color buttons does not shift neighboring buttons or change button dimensions.
    page.locator("summary", has_text="Advanced handwriting settings").click()
    anno_group = page.locator(".control-group", has_text="Realism: handwritten circles & annotations")
    anno_group.locator('input[type="checkbox"]').check()
    red_btn = anno_group.get_by_role("button", name="Grading red", exact=True)
    same_ink_btn = anno_group.get_by_role("button", name="Same as body ink", exact=True)
    expect(red_btn).to_be_visible()
    expect(same_ink_btn).to_be_visible()
    red_btn.scroll_into_view_if_needed()
    neighbor_before = same_ink_btn.bounding_box()
    red_btn.click()
    neighbor_after = same_ink_btn.bounding_box()
    assert neighbor_after == neighbor_before, (
        f"Clicking annotation color shifted neighbor: {neighbor_before} -> {neighbor_after}"
    )
    red_before = red_btn.bounding_box()
    same_ink_btn.click()
    red_after = red_btn.bounding_box()
    assert red_after == red_before, (
        f"Switching annotation color shifted button: {red_before} -> {red_after}"
    )


def preset_controls(context, origin):
    page = context.new_page()
    page.goto(origin)
    draft = page.locator("textarea")
    draft.fill("Keep this text")
    page.locator(".header-looks .preset-trigger").click()
    cards = page.locator(".preset-card-btn")
    expect(cards).to_have_count(6)
    for card in cards.all():
        card.click()
        expect(card).to_have_attribute("aria-pressed", "true")
        expect(draft).to_have_value("Keep this text")
    page.get_by_role("button", name="Customize", exact=True).click()
    page.locator("summary", has_text="Advanced handwriting settings").click()
    for name, value in [("Natural casual notes", 0.6), ("Official markup / draft", 1.3), ("Neat layout", 0)]:
        page.get_by_role("button", name=name, exact=True).click()
        if name == "Official markup / draft":
            groups = page.locator(".inspector-disclosure .control-group")
            expect(groups.locator("select[id$='-scratchStyle'] option")).to_have_count(14)
            expect(groups.locator("select[id$='-annotationStyle'] option")).to_have_count(5)
            expect(groups.locator("select")).to_have_count(3)
        page.wait_for_function("""v => JSON.parse(localStorage.getItem(
            'text2handwriting_handwriting_v1'))?.positionDisarray === v""", arg=value)
    for label in ["Horizontal jitter", "Vertical line jitter", "Ink opacity variation"]:
        slider = page.get_by_role("slider", name=label, exact=True)
        slider.press("End")
    page.wait_for_function("""() => {
        const h = JSON.parse(localStorage.getItem('text2handwriting_handwriting_v1'));
        return h.xVariance === 2 && h.lineHeightVariance === 2 && h.opacityVariance === 0.28;
    }""")
    page.reload()
    expect(draft).to_have_value("Keep this text")
    page.get_by_role("button", name="Customize", exact=True).click()
    page.locator("summary", has_text="Advanced handwriting settings").click()
    expect(page.get_by_role("slider", name="Ink opacity variation")).to_have_value("0.28")


def legacy_handwriting_controls(context, origin):
    page = context.new_page()
    page.goto(origin + "manifest.webmanifest")
    # The pre-studio typography slider accepted odd indents; restore a saved draft.
    page.evaluate("""() => {
      localStorage.setItem('text2handwriting_text_v1', 'Original text');
      localStorage.setItem('text2handwriting_handwriting_v1', JSON.stringify({
        paragraphIndent: 3, lineHeight: 81, fontSize: 44, letterSpacing: 5,
        alignToLines: false, smartSignatureAlign: false, fontFamily: 'serif',
        penType: 'pencil', inkColor: '#1d4ed8'
      }));
    }""")
    page.goto(origin)
    page.get_by_role("button", name="Customize", exact=True).click()
    drawer = page.locator("#inspector-drawer")
    expect(drawer.locator(".persona-grid button")).to_have_count(4)
    expect(drawer.locator(".pen-chip")).to_have_count(4)
    expect(drawer.locator(".color-swatch")).to_have_count(6)
    indent = drawer.get_by_role("slider", name="First-line indent cells")
    height = drawer.get_by_role("slider", name="Line height", exact=True)
    expect(indent).to_have_value("3")
    indent.press("ArrowLeft")
    indent.press("ArrowLeft")
    expect(indent).to_have_value("1")
    drawer.get_by_title("Reset font to default", exact=True).click()
    expect(drawer.get_by_label("Handwriting & system fonts")).to_have_value("Ma Shan Zheng")
    expect(drawer.get_by_role("button", name="Pencil", exact=True)).to_have_attribute("aria-pressed", "true")
    drawer.get_by_title("Reset pen and ink").click()
    expect(drawer.get_by_role("button", name="Gel pen", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(drawer.get_by_role("button", name="Gel black")).to_have_attribute("aria-pressed", "true")
    expect(height).to_have_value("81")
    drawer.get_by_title("Reset font size, line height").click()
    expect(height).to_have_value("56")
    expect(indent).to_have_value("1")
    drawer.get_by_title("Reset freeform layout").click()
    expect(indent).to_have_value("2")
    snap = drawer.get_by_label("Snap to paper ruling")
    expect(snap).to_be_checked()
    height.press("End")
    expect(snap).not_to_be_checked()
    expect(height).to_have_value("100")
    indent.press("ArrowRight")
    page.wait_for_function("""() => {
      const h = JSON.parse(localStorage.getItem('text2handwriting_handwriting_v1'));
      return h.paragraphIndent === 3 && h.lineHeight === 100 && h.fontSize === 38 &&
        h.letterSpacing === 3 && h.smartSignatureAlign && !h.alignToLines;
    }""")
    page.reload()
    expect(page.locator("textarea")).to_have_value("Original text")
    page.get_by_role("button", name="Customize", exact=True).click()
    expect(indent).to_have_value("3")
    expect(height).to_have_value("100")
    for persona in drawer.locator(".persona-grid button").all():
        persona.click()
        expect(persona).to_have_attribute("aria-pressed", "true")
        expect(page.locator("textarea")).to_have_value("Original text")


def paper_controls(context, origin):
    page = editor(context, origin)
    page.locator("textarea").fill("Keep me")
    open_paper_inspector(page)
    drawer = page.locator("#inspector-drawer")
    expect(drawer.locator(".paper-tile")).to_have_count(7)
    expect(drawer.locator(".hd-paper-chip")).to_have_count(4)
    expect(drawer.locator("[data-texture]")).to_have_count(4)
    drawer.locator(".paper-tile-custom").click()
    expect(drawer.locator(".paper-tile-custom")).to_have_attribute("aria-pressed", "true")
    upload_background(page, "#ff0000")
    expect(drawer.get_by_text("Fit to background image (custom)", exact=False)).to_be_visible()
    drawer.locator(".paper-tile-grid").click()
    columns = drawer.get_by_role("slider", name="Essay grid columns")
    columns.press("End")
    expect(columns).to_have_value("28")
    drawer.get_by_label("Align baseline to ruling").uncheck()
    drawer.get_by_title("Reset grid and line").click()
    expect(columns).to_have_value("20")
    expect(drawer.get_by_label("Align baseline to ruling")).to_be_checked()
    drawer.get_by_role("button", name="Wide left margin", exact=True).click()
    left = drawer.get_by_role("slider", name="Left writing margin")
    expect(left).to_have_value("160")
    drawer.get_by_title("Reset writing margins").click()
    expect(left).to_have_value("110")
    drawer.locator(".paper-tile-custom").click()
    drawer.get_by_role("button", name="B5", exact=True).click()
    drawer.get_by_title("Reset paper type and size").click()
    expect(drawer.locator(".paper-tile-ruled")).to_have_attribute("aria-pressed", "true")
    expect(drawer.get_by_role("button", name="A4", exact=True)).to_have_attribute("aria-pressed", "true")
    page.wait_for_function("""() => {
      const p = JSON.parse(localStorage.getItem('text2handwriting_paper_v1'));
      return p?.type === 'ruled' && p.size === 'a4' && p.customImageUrl?.startsWith('data:image/');
    }""")
    page.reload()
    open_paper_inspector(page)
    expect(drawer.get_by_title("Clear the custom background")).to_be_visible()
    drawer.get_by_title("Clear the custom background").click()
    drawer.locator(".hd-paper-chip").first.click()
    expect(drawer.locator('[data-texture="photo"]')).to_have_attribute("aria-pressed", "true")
    drawer.get_by_role("tab", name="Handwriting", exact=True).click()
    drawer.get_by_role("tab", name="Paper", exact=True).click()
    expect(drawer.locator(".hd-paper-chip").first).to_have_attribute("aria-pressed", "true")
    drawer.get_by_title("Reset camera lighting").click()
    expect(drawer.locator('[data-texture="clean"]')).to_have_attribute("aria-pressed", "true")
    expect(drawer.get_by_title("Clear the custom background")).to_be_visible()
    drawer.get_by_title("Reset showcase paper").click()
    expect(drawer.get_by_title("Clear the custom background")).to_have_count(0)
    expect(drawer.locator(".paper-tile-ruled")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("textarea")).to_have_value("Keep me")


def markup_and_zoom(context, origin):
    page = editor(context, origin)
    draft = page.locator("textarea")
    draft.fill("ab")
    draft.evaluate("el => el.setSelectionRange(1, 1)")
    page.get_by_role("button", name="More", exact=True).click()
    page.get_by_role("button", name="Insert mark:", exact=True).click()
    examples = page.locator(".markup-example")
    expect(examples).to_have_count(6)
    examples.nth(2).click()
    expect(draft).to_have_value("a[u]keyword[/u]b")
    page.locator(".dock-zoom-trigger").click()
    zoom_out = page.get_by_role("button", name="Zoom out", exact=True)
    for _ in range(15):
        if zoom_out.is_disabled():
            break
        zoom_out.click()
    expect(page.locator(".dock-zoom-trigger")).to_have_text("1%")
    page.get_by_role("button", name="Fit page", exact=True).click()
    page.set_viewport_size({"width": 360, "height": 740})
    page.get_by_role("button", name="Preview", exact=True).click()
    page.get_by_role("button", name="More", exact=True).click()
    page.get_by_role("button", name="Insert mark:", exact=True).click()
    examples.last.click()
    expect(draft).to_be_visible()
    expect(draft).to_have_value("a[u]keyword[/u][right]Applicant: Li Hua[/right]b")


def mobile_drawing_dock(context, origin):
    page = context.new_page()
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(origin)
    page.locator("textarea").fill("Test line\n" * 100)
    page.get_by_role("button", name="Preview", exact=True).click()
    page.locator(".mobile-looks-bar .preset-trigger").click()
    expect(page.locator(".preset-card-btn")).to_have_count(6)
    page.get_by_role("button", name="Close", exact=True).click()
    page.locator(".dock-btn-label").last.click()
    page.locator(".doodle-canvas").click()
    expect(page.locator(".dock-drawing")).to_be_visible()
    for width in [390, 360, 320]:
        page.set_viewport_size({"width": width, "height": 844})
        buttons = page.locator(".desk-dock button")
        expect(buttons).to_have_count(8)
        assert buttons.evaluate_all("""buttons => buttons.every(el => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.height >= 36 &&
            el.scrollWidth <= el.clientWidth &&
            el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
        })"""), f"Dock overflow at {width}px"
    page.locator(".dock-zoom-trigger").click()
    page.get_by_role("button", name="Zoom in", exact=True).click()


def mobile_workspace(context, origin):
    page = context.new_page()
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(origin)
    draft = page.get_by_role("textbox", name="Document text")
    draft.fill("A draft on a small screen")
    more = page.get_by_role("button", name="More", exact=True)
    more.click()
    expect(page.get_by_role("combobox", name="Interface language")).to_be_visible()
    more.press("Escape")
    expect(more).to_have_attribute("aria-expanded", "false")
    page.get_by_role("button", name="Preview", exact=True).click()
    expect(draft).to_be_hidden()
    expect(page.locator(".preview-canvas")).to_be_visible()
    viewport = page.locator(".preview-canvas-container")
    page.wait_for_function("""() => {
      const viewport = document.querySelector('.preview-canvas-container');
      return viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight;
    }""")
    page.locator(".dock-zoom-trigger").click()
    page.get_by_role("button", name="Zoom in", exact=True).click()
    assert viewport.evaluate("el => el.scrollWidth > el.clientWidth")
    page.get_by_role("button", name="Fit page", exact=True).click()
    assert viewport.evaluate("el => el.scrollWidth <= el.clientWidth")
    expect(page.get_by_text("Pen", exact=True)).to_be_visible()
    page.locator(".mobile-customize-btn").click()
    page.get_by_role("tab", name="Paper", exact=True).click()
    guides = page.get_by_label("Margin guides")
    guides.check()
    expect(guides).to_be_checked()
    page.get_by_role("button", name="Close", exact=True).click()
    with page.expect_download() as download:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    assert download.value.suggested_filename.endswith(".png")
    page.get_by_role("button", name="Edit", exact=True).click()
    expect(draft).to_have_value("A draft on a small screen")
    expect(page.locator(".preview-canvas")).to_be_hidden()


def wait_for_save(page, text):
    page.wait_for_function("([key, text]) => localStorage.getItem(key) === text", arg=[TEXT_KEY, text])


def multi_tab(context, origin):
    first = context.new_page()
    first.goto(origin + "manifest.webmanifest")
    first.evaluate("""() => {
      localStorage.setItem('autohand_text_v1', 'Legacy draft');
      localStorage.setItem('autohand_paper_v1', JSON.stringify({type: 'blank'}));
    }""")
    first.goto(origin)
    expect(first.locator("textarea")).to_have_value("Legacy draft")
    old = editor(context, origin)
    paper_only = editor(context, origin)
    first.locator("textarea").fill("Newer draft")
    wait_for_save(first, "Newer draft")
    old.goto("about:blank")
    assert saved_text(first) == "Newer draft", "Closing a pristine tab overwrote the newer draft"
    paper_only.get_by_role("button", name="Grid", exact=True).click()
    paper_only.wait_for_function("""() =>
      JSON.parse(localStorage.getItem('text2handwriting_paper_v1')).type === 'grid'""")
    assert saved_text(first) == "Newer draft", "Changing paper overwrote the newer draft"
    paper_only.locator("textarea").fill("My conflicting edits")
    expect(paper_only.get_by_role("status")).to_contain_text("Another tab")
    expect(paper_only.locator("textarea")).to_have_value("My conflicting edits")
    assert saved_text(first) == "Newer draft", "Conflicting edits overwrote the newer draft"
    first.locator("textarea").fill("")
    wait_for_save(first, "")
    first.reload()
    expect(first.locator("textarea")).to_have_value("")


def concurrent_text(context, origin):
    first = editor(context, origin)
    second = editor(context, origin)
    edits = ["First tab edit", "Second tab edit"]
    for page, value in zip([first, second], edits):
        page.locator("textarea").fill(value)
    first.wait_for_function("([key, values]) => values.includes(localStorage.getItem(key))", arg=[TEXT_KEY, edits])
    winner = saved_text(first)
    losing_page = second if winner == edits[0] else first
    expect(losing_page.get_by_role("status")).to_contain_text("Another tab")
    expect(losing_page.locator("textarea")).to_have_value(edits[1] if winner == edits[0] else edits[0])
    assert saved_text(first) == winner


def blocked_storage(context, origin):
    context.add_init_script("""Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Blocked storage', 'SecurityError'); }
    })""")
    page = editor(context, origin)
    page.locator("textarea").fill("Session edit")
    expect(page.get_by_role("status")).to_contain_text("could not be saved")
    expect(page.locator("textarea")).to_have_value("Session edit")


def quota_failure(context, origin):
    page = editor(context, origin)
    page.locator("textarea").fill("Saved draft")
    wait_for_save(page, "Saved draft")
    page.evaluate("""(textKey) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === textKey) throw new DOMException('Full storage', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    }""", TEXT_KEY)
    page.locator("textarea").fill("Unsaved edits")
    expect(page.get_by_role("status")).to_contain_text("could not be saved")
    expect(page.locator("textarea")).to_have_value("Unsaved edits")
    assert saved_text(page) == "Saved draft"


def draw_mark(page):
    pen = page.get_by_role("button", name="Pen (draw arrows/diagrams on the paper)")
    clear_btn = page.get_by_role("button", name="Clear drawings on this page")
    if clear_btn.count() == 0:
        layer = page.locator(".doodle-canvas")
        if layer.evaluate("el => getComputedStyle(el).pointerEvents") == "none":
            pen.click()
        layer.click(position={"x": 48, "y": 55})
    return page.locator(".doodle-canvas").evaluate("el => el.toDataURL()")


def replacement(context, origin, action):
    page = editor(context, origin)
    textarea = page.locator("textarea")
    textarea.fill("Original document")
    layer = page.locator(".doodle-canvas")
    empty_layer = layer.evaluate("el => el.toDataURL()")
    marked_layer = draw_mark(page)
    assert marked_layer != empty_layer
    textarea.fill("Original document, edited")
    assert layer.evaluate("el => el.toDataURL()") == marked_layer

    def replace():
        if action == "import":
            page.locator('input[accept*=".docx"]').set_input_files({
                "name": "new.txt", "mimeType": "text/plain", "buffer": b"Imported document",
            })
        elif action == "Sample":
            page.get_by_role("button", name="More", exact=True).click()
            page.get_by_role("button", name="Sample", exact=True).click()
        else:
            page.get_by_role("button", name=action, exact=True).click()

    with page.expect_event("dialog") as pending:
        page.once("dialog", lambda dialog: dialog.dismiss())
        replace()
    assert pending.value.type == "confirm"
    assert "Hand-drawn annotations" in pending.value.message
    expect(textarea).to_have_value("Original document, edited")
    assert layer.evaluate("el => el.toDataURL()") == marked_layer

    page.once("dialog", lambda dialog: dialog.accept())
    replace()
    expect(textarea).not_to_have_value("Original document, edited")
    expect(page.get_by_role("button", name="Clear drawings on this page")).to_have_count(0)
    assert layer.evaluate("el => el.toDataURL()") == empty_layer

    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    first = output.value.path().read_bytes()
    draw_mark(page)
    page.get_by_role("button", name="Clear drawings on this page").click()
    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    assert first == output.value.path().read_bytes(), "Replacement export still contained the old mark"


def image_pixels(page, image_bytes):
    return page.evaluate("""async (data) => {
      const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(10, 10, 1, 1).data.slice(0, 3)];
    }""", base64.b64encode(image_bytes).decode())


def upload_background(page, color):
    encoded = page.evaluate("""color => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 160;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 160, 160);
      return canvas.toDataURL().split(',')[1];
    }""", color)
    page.locator('input[accept="image/*"]').set_input_files({
        "name": "paper.png", "mimeType": "image/png", "buffer": base64.b64decode(encoded),
    })


def background_snapshot(context, origin):
    page = editor(context, origin)
    set_standard_quality(page)
    page.locator("textarea").fill("Document at the moment of export")
    open_paper_inspector(page)
    upload_background(page, "#ff0000")
    page.wait_for_function("""() => {
      const ctx = document.querySelector('.preview-canvas').getContext('2d');
      return ctx.getImageData(10, 10, 1, 1).data[0] === 255;
    }""")
    page.evaluate("""() => {
      const NativeImage = window.Image;
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      window.queuedBackgrounds = [];
      window.Image = function (...args) {
        const image = new NativeImage(...args);
        Object.defineProperty(image, 'src', {
          get() { return src.get.call(image); },
          set(url) {
            if (image.crossOrigin === 'anonymous') {
              window.queuedBackgrounds.push(() => src.set.call(image, url));
            } else {
              src.set.call(image, url);
            }
          },
        });
        return image;
      };
    }""")
    upload_background(page, "#0000ff")
    page.wait_for_function("window.queuedBackgrounds.length > 0 && document.fonts.status === 'loaded'")
    assert page.evaluate("window.queuedBackgrounds.length") == 1, "Preview and export loaded separate images"
    assert page.locator(".preview-canvas").evaluate("""el => {
      const pixels = el.getContext('2d').getImageData(10, 10, 1, 1).data;
      return !(pixels[0] === 255 && pixels[1] === 0 && pixels[2] === 0);
    }"""), "Live preview still showed the previous background during the new load"
    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
        page.locator("textarea").fill("Later edit")
        first_count = page.evaluate("window.queuedBackgrounds.length")
        upload_background(page, "#00ff00")
        page.wait_for_function("count => window.queuedBackgrounds.length > count", arg=first_count)
        page.evaluate("window.queuedBackgrounds.splice(0).forEach(load => load())")
    exported = output.value.path().read_bytes()
    assert image_pixels(page, exported) == [0, 0, 255], "Export didn't use the blue background selected at click"
    page.wait_for_function("""() => document.querySelector('.preview-canvas')
      .getContext('2d').getImageData(10, 10, 1, 1).data[1] === 255""")
    page.locator("textarea").fill("Document at the moment of export")
    upload_background(page, "#0000ff")
    page.wait_for_function("window.queuedBackgrounds.length > 0")
    page.evaluate("window.queuedBackgrounds.splice(0).forEach(load => load())")
    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    assert output.value.path().read_bytes() == exported, "Later edits changed the in-flight document snapshot"


def document_outputs(context, origin):
    page = editor(context, origin)
    set_standard_quality(page)
    page.locator("textarea").fill("\n".join(f"Printed line {i}" for i in range(20)))
    open_paper_inspector(page)
    upload_background(page, "#ff0000")
    pagination = page.get_by_role("button", name="Page 1 / 2", exact=True)
    expect(pagination).to_be_visible()
    expect(pagination).to_have_text(re.compile(r"^(Page )?1 / 2$"), use_inner_text=True)
    page.wait_for_function("""() => {
      const pixels = document.querySelector('.preview-canvas').getContext('2d')
        .getImageData(10, 10, 1, 1).data;
      return pixels[0] === 255 && pixels[1] === 0 && pixels[2] === 0;
    }""")

    def download(option):
        page.get_by_role("button", name="Export", exact=True).click()
        with page.expect_download() as output:
            page.get_by_role("button", name=option, exact=True).click()
        return output.value.path().read_bytes()

    unmarked = download("Export current page (PNG)")
    draw_mark(page)
    marked = download("Export current page (PNG)")
    assert marked != unmarked and image_pixels(page, marked) == [255, 0, 0]
    page.get_by_label("Margin guides").check()
    assert download("Export current page (PNG)") == marked, "Export included the preview guides"

    def assert_red_image(data):
        red, green, blue = image_pixels(page, data)
        assert red > 245 and green < 10 and blue < 10, "Output lost the red background"

    assert_red_image(download("Export current page (JPG)"))
    with zipfile.ZipFile(io.BytesIO(download("Export all as ZIP (images)"))) as archive:
        assert len(archive.namelist()) == 2
        assert archive.read(archive.namelist()[0]) == marked
        assert_red_image(archive.read(archive.namelist()[1]))
    pdf = download("Export all as PDF")
    assert len(re.findall(rb"/Type /Page\b", pdf)) == 2
    embedded_images = re.findall(rb"\xff\xd8\xff.*?\xff\xd9", pdf, re.S)
    assert len(embedded_images) == 2
    for image in embedded_images:
        assert_red_image(image)

    page.evaluate("""() => {
      const appendChild = Node.prototype.appendChild;
      Node.prototype.appendChild = function (node) {
        if (node instanceof HTMLIFrameElement) {
          const onload = node.onload;
          node.onload = function (...args) {
            const frame = node.contentWindow;
            frame.print = () => {
              const doc = frame.document;
              window.printSnapshot = {
                html: doc.documentElement.outerHTML,
                image: doc.querySelector('img').src,
              };
              setTimeout(() => frame.dispatchEvent(new Event('afterprint')), 0);
            };
            onload?.apply(this, args);
          };
        }
        return appendChild.call(this, node);
      };
    }""")
    page.get_by_role("button", name="Export", exact=True).click()
    page.get_by_role("button", name="Print current page", exact=True).click()
    page.wait_for_function("window.printSnapshot !== undefined")
    snapshot = page.evaluate("window.printSnapshot")
    assert base64.b64decode(snapshot["image"].split(",", 1)[1]) == marked
    preview = context.new_page()
    preview.set_content(snapshot["html"])
    print_pdf = preview.pdf(print_background=True, prefer_css_page_size=True)
    assert len(re.findall(rb"/Type /Page\b", print_pdf)) == 1
    dimensions = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]", print_pdf)
    assert dimensions, "Print output has no page dimensions"
    assert all(abs(float(side) - 210 * 72 / 25.4) < 2 for side in dimensions.groups())


def track_arabic_drawing(context):
    context.set_default_navigation_timeout(15_000)
    context.route("https://fonts.googleapis.com/**", lambda route: route.abort())
    context.add_init_script("""(() => {
      window.textDraws = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...rest) {
        if (this.canvas.classList.contains('preview-canvas')) {
          const point = this.getTransform().transformPoint({x, y});
          window.textDraws.push({
            text, x: point.x, y: point.y, direction: this.direction, align: this.textAlign,
          });
        }
        return fillText.call(this, text, x, y, ...rest);
      };
    })()""")


def arabic_sample(context, origin):
    context.add_init_script("localStorage.setItem('text2handwriting_language', 'ar')")
    track_arabic_drawing(context)
    page = editor(context, origin)
    assert page.locator("textarea").input_value().startswith("تقرير مختبر الفيزياء")
    page.wait_for_function("""() => window.textDraws.some(line =>
      line.text.startsWith('تقرير مختبر الفيزياء') && line.direction === 'rtl' && line.align === 'right')""")


def arabic_mixed_outputs(context, origin):
    track_arabic_drawing(context)
    page = editor(context, origin)
    set_standard_quality(page)
    first_line = "النتيجة (CPU 123) هي ٤٥٫٦"
    second_line = "CPU 123 (اختبار المعالج)"
    phrase = "تتصل الحروف العربية داخل كل كلمة"
    paragraph = " ".join([phrase] * 4 + ["(RAM 456)"] + [phrase] * 4) + " خاتمة"
    page.evaluate("window.textDraws = []")
    page.locator("textarea").fill("\n".join([first_line, second_line, paragraph]))
    page.wait_for_function("""([rtl, ltr]) => {
      const right = window.textDraws.find(line => line.text === rtl);
      const left = window.textDraws.find(line => line.text === ltr);
      return right?.direction === 'rtl' && right.align === 'right'
        && left?.direction === 'ltr' && left.align === 'left'
        && window.textDraws.some(line => line.text.includes('خاتمة'));
    }""", arg=[first_line, second_line])
    draws = page.evaluate("window.textDraws")
    lines = sorted({line["y"]: line for line in draws}.values(), key=lambda line: line["y"])
    assert lines[0]["x"] > lines[1]["x"]
    assert len(lines) > 3 and all(line["direction"] == "rtl" for line in lines[2:])
    assert " ".join(line["text"] for line in lines[2:]) == paragraph
    assert any("(RAM 456)" in line["text"] for line in lines[2:])

    canvas = page.locator(".preview-canvas")
    await_fonts = """async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }"""
    page.evaluate(await_fonts)
    expected_png = canvas.evaluate("el => el.toDataURL('image/png').split(',')[1]")
    expected_jpeg = canvas.evaluate("el => el.toDataURL('image/jpeg', 0.92).split(',')[1]")
    with page.expect_download() as output:
        page.get_by_role("button", name="Download PNG", exact=True).click()
    assert output.value.path().read_bytes() == base64.b64decode(expected_png), "PNG differs from the Arabic preview"
    page.get_by_role("button", name="Export", exact=True).click()
    with page.expect_download() as output:
        page.get_by_role("button", name="Export all as PDF", exact=True).click()
    pdf = output.value.path().read_bytes()
    assert len(re.findall(rb"/Type /Page\b", pdf)) == 1
    assert base64.b64decode(expected_jpeg) in pdf, "PDF used a different Arabic layout than the preview"

    page.get_by_role("button", name="More", exact=True).click()
    page.get_by_role("combobox", name="Interface language").select_option("ar")
    expect(page.locator("html")).to_have_attribute("dir", "rtl")
    page.evaluate(await_fonts)
    assert canvas.evaluate("el => el.toDataURL().split(',')[1]") == expected_png


def txt_indentation(context, origin):
    page = editor(context, origin)
    textarea = page.locator("textarea")
    upload = page.locator('input[accept*=".txt"]')
    note = "　　第一行\n第二行  \n"
    for encoding in ("utf-8", "gb18030"):
        textarea.fill("Existing document")
        page.once("dialog", lambda dialog: dialog.accept())
        upload.set_input_files({"name": "notes.txt", "mimeType": "text/plain", "buffer": note.encode(encoding)})
        expect(textarea).to_have_value(note)
    with page.expect_event("dialog") as pending:
        page.once("dialog", lambda dialog: dialog.accept())
        upload.set_input_files({"name": "blank.txt", "mimeType": "text/plain", "buffer": b" \t\n "})
    assert pending.value.type == "alert" and "No text could be extracted" in pending.value.message
    expect(textarea).to_have_value(note)


def paper_effects(context, origin, effect):
    page = editor(context, origin)
    page.locator("textarea").fill("")
    set_standard_quality(page)
    open_paper_inspector(page)
    vignette = page.get_by_label("Edge vignette")
    canvas = page.locator(".preview-canvas")

    def select_texture(mode):
        page.locator(f'button[data-texture="{mode}"]').click()

    def png():
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        return canvas.evaluate("el => el.toDataURL().split(',')[1]")

    select_texture("clean")
    vignette.uncheck()
    clean = png()
    if effect == "textures":
        textures = {clean}
        for mode in ["creased", "vintage", "photo"]:
            select_texture(mode)
            vignette.uncheck()
            textures.add(png())
        assert len(textures) == 4, "Expected four distinct textures with vignette disabled"
        expected = png()
        with page.expect_download() as downloaded:
            page.get_by_role("button", name="Download PNG", exact=True).click()
        assert downloaded.value.path().read_bytes() == base64.b64decode(expected)
    else:
        select_texture("photo")
        vignette.uncheck()
        photo = png()
        assert photo != clean, "Turning off vignette removed photo lighting"
        vignette.check()
        assert png() != photo, "Vignette control did not change the photo pixels"
        select_texture("creased")
        expect(vignette).to_be_checked()
        vignette.uncheck()
        select_texture("photo")
        expect(vignette).not_to_be_checked()
        assert png() == photo


def latest_language_selection(context, origin, choice):
    page = editor(context, origin)
    page.get_by_role("button", name="More", exact=True).click()
    selector = page.locator("#header-more-menu select")
    delayed = []
    arabic_chunk = re.compile(r"/assets/ar-[^/]+\.js$")
    page.route(arabic_chunk, lambda route: delayed.append(route))
    with page.expect_event("request", predicate=lambda request: arabic_chunk.search(request.url)):
        selector.select_option("ar")
    expect(selector).to_have_value("ar")
    selector.select_option(choice)
    expect(page.locator("html")).to_have_attribute("lang", choice)
    expect(page.get_by_role("button", name="微调" if choice == "zh-CN" else "Customize", exact=True)).to_be_visible()
    newer_title = page.title()
    with page.expect_event("requestfinished", predicate=lambda request: arabic_chunk.search(request.url)):
        delayed.pop().continue_()
    page.wait_for_load_state("networkidle")
    expect(selector).to_have_value(choice)
    expect(page.locator("html")).to_have_attribute("dir", "ltr")
    assert page.title() == newer_title
    assert page.evaluate("localStorage.getItem('text2handwriting_language')") == choice


def named_paper_sliders(context, origin):
    page = editor(context, origin)
    open_paper_inspector(page)
    names = ["Left writing margin", "Right wrap margin", "Top first-line margin", "Bottom last-line margin"]
    for name in ["Line spacing (ruling gap)", *names]:
        expect(page.get_by_role("slider", name=name, exact=True)).to_be_visible()
    page.get_by_role("button", name="Grid paper", exact=True).click()
    for name in ["Essay grid columns", *names]:
        expect(page.get_by_role("slider", name=name, exact=True)).to_be_visible()
    slider = page.get_by_role("slider", name="Essay grid columns", exact=True)
    current = int(slider.input_value())
    slider.press("ArrowRight")
    expect(slider).to_have_value(str(current + 1))


def long_document_updates(context, origin, control):
    page = editor(context, origin)
    page.set_default_timeout(20_000)
    phrase = "今天我们记录春雨来临后的校园变化。树叶上的水珠沿着叶脉滑落，操场边的积水映出灰白色的天空。"
    note = ("\n".join([phrase] * 1_200))[:50_000]
    page.locator("textarea").fill(note)
    wait_for_save(page, note)
    if control == "brightness":
        open_paper_inspector(page)
        upload_background(page, "#808080")
        page.wait_for_function("""() => document.querySelector('.preview-canvas')
          .getContext('2d').getImageData(10, 10, 1, 1).data[0] === 128""")

    result = page.evaluate(r"""async (control) => {
      const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await document.fonts.ready;
      await afterPaint();

      let sample;
      const split = String.prototype.split;
      String.prototype.split = function (separator, ...rest) {
        if (sample && this.length >= 50_000 && separator?.source === '\\r?\\n') sample.layouts++;
        return split.call(this, separator, ...rest);
      };
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (sample && this.canvas.classList.contains('preview-canvas')) sample.draws++;
        return clearRect.apply(this, args);
      };

      const slider = control === 'brightness';
      const field = document.querySelector(slider
        ? '#inspector-drawer input[min="0.6"][max="1.4"]'
        : 'textarea');
      const setValue = Object.getOwnPropertyDescriptor(
        slider ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value',
      ).set;
      const stats = document.querySelector('.writing-stats');
      const before = stats.textContent;
      const samples = [];
      try {
        for (let index = 0; index < 7; index++) {
          sample = { layouts: 0, draws: 0 };
          const start = performance.now();
          const value = slider ? String(0.65 + index * 0.1) : field.value + '字';
          setValue.call(field, value);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          await afterPaint();
          samples.push({ ...sample, ms: performance.now() - start });
          sample = undefined;
        }
        return { before, after: stats.textContent, samples };
      } finally {
        String.prototype.split = split;
        CanvasRenderingContext2D.prototype.clearRect = clearRect;
      }
    }""", control)
    samples = result["samples"]
    print(f"  50k {control}: median {median(x['ms'] for x in samples):.1f} ms; "
          f"paragraph splits {[x['layouts'] for x in samples]}, draws {[x['draws'] for x in samples]}", flush=True)
    if control == "brightness":
        assert result["before"] == result["after"], "Visual adjustment changed document stats"
        assert all(x["layouts"] == 0 for x in samples), "Visual adjustment re-typeset the document"
        pixel = page.locator(".preview-canvas").evaluate("el => el.getContext('2d').getImageData(10, 10, 1, 1).data[0]")
        assert pixel > 128, "Brightness did not change the canvas pixels"
        page.get_by_role("button", name="A5", exact=True).click()
        expect(page.locator(".writing-stats")).not_to_have_text(result["after"])
    else:
        assert result["before"] != result["after"], "Text edits didn't update the layout stats"
    assert all(x["draws"] == 1 for x in samples), "A settled font caused duplicate preview drawing"


def pdf_intermediate_progress(context, origin):
    page = editor(context, origin)
    set_standard_quality(page)
    page.locator("textarea").fill("\n".join(f"PDF progress test line {i}" for i in range(100)))
    expect(page.get_by_text("Page 1 / 4", exact=True)).to_be_visible()
    page.evaluate(r"""() => {
      window.pdfFrames = [];
      const record = () => {
        const text = document.querySelector('.modal-card')?.textContent;
        const match = text?.match(/Completed (\d+) \/ (\d+) pages/);
        if (match) window.pdfFrames.push(Number(match[1]));
        requestAnimationFrame(record);
      };
      requestAnimationFrame(record);
    }""")
    with page.expect_download(timeout=30_000) as output:
        page.get_by_role("button", name="Export PDF", exact=True).click()
    assert len(re.findall(rb"/Type /Page\b", output.value.path().read_bytes())) == 4
    visible_pages = sorted(set(page.evaluate("window.pdfFrames")))
    print(f"  PDF progress frames: {visible_pages}", flush=True)
    assert any(0 < step < 4 for step in visible_pages), "PDF showed no intermediate progress on a browser frame"


def preview_waits_for_loading_fonts(context, origin):
    page = editor(context, origin)
    after_paint = "async () => { await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }"
    page.evaluate("async () => { await document.fonts.ready; }")
    page.evaluate(after_paint)
    pending = []
    font_path = "**/fonts/LongCang-Regular.ttf"
    page.route(font_path, lambda route: pending.append(route))
    with page.expect_request(font_path):
        page.evaluate("""() => {
          window.fontDraws = 0;
          const clearRect = CanvasRenderingContext2D.prototype.clearRect;
          CanvasRenderingContext2D.prototype.clearRect = function (...args) {
            if (this.canvas.classList.contains('preview-canvas')) window.fontDraws++;
            return clearRect.apply(this, args);
          };
          const font = new FontFace('Slow preview font', 'url(/fonts/LongCang-Regular.ttf)');
          document.fonts.add(font);
          void font.load();
        }""")
    expect(page.locator("textarea")).to_be_visible()
    assert page.evaluate("document.fonts.status") == "loading"
    page.locator("textarea").fill("Repaint after the font has loaded.")
    page.evaluate(after_paint)
    assert page.evaluate("window.fontDraws") == 1
    pending.pop().continue_()
    page.evaluate("async () => { await document.fonts.ready; }")
    page.evaluate(after_paint)
    assert page.evaluate("window.fontDraws") == 2, "The preview did not repaint after an actual font load"


def offline(context, url):
    page = editor(context, url)
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    page.locator("textarea").fill("Saved before going offline")
    wait_for_save(page, "Saved before going offline")
    assert page.evaluate("""async () => Boolean(await caches.match(location.href)
      || await caches.match(new URL('index.html', location.href)))"""), "SW did not cache the entry HTML"
    context.set_offline(True)
    reopened = editor(context, url)
    expect(reopened.locator("textarea")).to_have_value("Saved before going offline")
    reopened.locator("textarea").fill("Edited offline")
    wait_for_save(reopened, "Edited offline")


def cache_isolation(context, origin):
    page = context.new_page()
    page.goto(origin + "manifest.webmanifest")
    page.evaluate("""async () => {
      const cache = await caches.open('another-app-cache');
      await cache.put('/other/app.js', new Response('other app'));
    }""")
    subpath = editor(context, origin + "handwriting/")
    subpath.wait_for_function("navigator.serviceWorker.controller !== null")
    assert subpath.evaluate("caches.has('another-app-cache')"), "Subpath worker deleted another app's cache"
    subpath_keys = set(subpath.evaluate("caches.keys()"))
    root = editor(context, origin)
    root.wait_for_function("navigator.serviceWorker.controller !== null")
    assert subpath_keys <= set(root.evaluate("caches.keys()")), "Root worker deleted the subpath cache"
    assert root.evaluate("""async () =>
      await (await caches.match('/other/app.js'))?.text()""") == "other app"


def worker_update(context, origin, server, dist):
    page = editor(context, origin)
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    page.locator("textarea").fill("Draft during update")
    wait_for_save(page, "Draft during update")
    original_worker = (dist / "sw.js").read_text(encoding="utf-8")
    original_build = re.search(r"const BUILD = (.+);", original_worker).group(1)
    build = json.loads(original_build)
    missing_asset = "assets/missing-test-resource.js"
    build["resources"].append(missing_asset)
    try:
        for suffix in ("404", "html"):
            build["version"] = f"test-failed-update-{suffix}"
            server.html_fallback_path = f"/{missing_asset}" if suffix == "html" else None
            server.replacement_worker = original_worker.replace(original_build, json.dumps(build)).encode()
            state = page.evaluate("""async () => {
              const registration = await navigator.serviceWorker.ready;
              const state = new Promise(resolve => registration.addEventListener('updatefound', () => {
                const worker = registration.installing;
                worker.addEventListener('statechange', () => {
                  if (worker.state === 'redundant' || worker.state === 'installed') resolve(worker.state);
                });
              }, { once: true }));
              await registration.update();
              return state;
            }""")
            assert state == "redundant", f"A shell with an invalid script response ({suffix}) installed"
            assert not page.evaluate("key => caches.has(key)", f"text2handwriting:%2F:{build['version']}:shell")

        assert page.evaluate("""async (path) => {
          const response = await fetch(path);
          return response.headers.get('content-type') === 'text/html' && !(await caches.match(path));
        }""", missing_asset), "A fallback HTML response entered the runtime cache"
        context.set_offline(True)
        page.reload()
        expect(page.locator("textarea")).to_have_value("Draft during update")
        context.set_offline(False)

        build["version"] = "test-complete-update"
        build["resources"].pop()
        server.replacement_worker = original_worker.replace(original_build, json.dumps(build)).encode()
        page.evaluate("async () => (await navigator.serviceWorker.ready).update()")
        page.wait_for_function("async () => Boolean((await navigator.serviceWorker.ready).waiting)")
        assert page.evaluate("caches.has('text2handwriting:%2F:test-complete-update:shell')")
        assert page.evaluate("caches.has('text2handwriting:%2F:' + "
                             + json.dumps(json.loads(original_build)["version"]) + " + ':shell')")
        page.close()
        fresh = editor(context, origin)
        fresh.wait_for_function("async () => navigator.serviceWorker.controller !== null && "
                                "!(await caches.has('text2handwriting:%2F:' + "
                                + json.dumps(json.loads(original_build)["version"]) + " + ':shell'))")
        expect(fresh.locator("textarea")).to_have_value("Draft during update")
    finally:
        server.replacement_worker = None
        server.html_fallback_path = None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", help="System Chrome executable")
    parser.add_argument("--case", help="Only run cases whose name includes this text")
    args = parser.parse_args()
    dist = Path(__file__).resolve().parents[1] / "dist"
    if not (dist / "index.html").is_file():
        parser.error("Run npm run build first")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticHandler, directory=str(dist)))
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}/"
    cases = {
        "studio minimal first-screen, look isolation and undo clear": studio_first_screen_and_flows,
        "studio layout stability and manual zoom preservation": studio_layout_stability,
        "studio preset controls and persistence": preset_controls,
        "restored handwriting controls": legacy_handwriting_controls,
        "restored paper controls": paper_controls,
        "restored markup and zoom": markup_and_zoom,
        "mobile multipage drawing dock": mobile_drawing_dock,
        "mobile workspace and PNG download": mobile_workspace,
        "multi-tab draft and legacy migration": multi_tab,
        "concurrent edits": concurrent_text,
        "blocked storage": blocked_storage,
        "quota failure": quota_failure,
        "document replacement by import": lambda ctx, base: replacement(ctx, base, "import"),
        "document replacement by sample": lambda ctx, base: replacement(ctx, base, "Sample"),
        "background and text snapshot": background_snapshot,
        "document output formats and print preview": document_outputs,
        "Arabic built-in sample": arabic_sample,
        "Arabic mixed text, wrapping, PNG and PDF": arabic_mixed_outputs,
        "P2 TXT indentation": txt_indentation,
        "P2 paper textures": lambda ctx, base: paper_effects(ctx, base, "textures"),
        "P2 independent vignette": lambda ctx, base: paper_effects(ctx, base, "vignette"),
        "P2 latest language selection": lambda ctx, base: latest_language_selection(ctx, base, "zh-CN"),
        "P2 latest language selection returning to English": lambda ctx, base: latest_language_selection(ctx, base, "en"),
        "P2 named paper sliders": named_paper_sliders,
        "Performance long edit and settled fonts": lambda ctx, base: long_document_updates(ctx, base, "typing"),
        "Performance long document brightness adjustment": lambda ctx, base: long_document_updates(ctx, base, "brightness"),
        "Performance intermediate PDF progress": pdf_intermediate_progress,
        "Performance preview waits for loading fonts": preview_waits_for_loading_fonts,
        "first offline reopen at root": offline,
        "first offline reopen at subpath": lambda ctx, base: offline(ctx, base + "handwriting/"),
        "same-origin cache isolation": cache_isolation,
        "failed and waiting worker updates": lambda ctx, base: worker_update(ctx, base, server, dist),
    }
    if args.case:
        cases = {name: run for name, run in cases.items() if args.case in name}
        if not cases:
            parser.error("No matching test case")
    failed = []
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=args.chrome, args=[
                "--no-proxy-server",
                "--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND",
            ])
            for name, run in cases.items():
                context = browser.new_context(
                    locale="en-US",
                    service_workers="block" if name.startswith("P2 latest language selection")
                    or name == "Performance preview waits for loading fonts" else "allow",
                )
                context.set_default_timeout(6_000)
                try:
                    run(context, origin)
                    print(f"PASS {name}", flush=True)
                except Exception as exc:
                    failed.append(name)
                    detail = str(exc).splitlines() or [type(exc).__name__]
                    print(f"FAIL {name}: {detail[0]}", flush=True)
                finally:
                    context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    return bool(failed)


if __name__ == "__main__":
    raise SystemExit(main())
