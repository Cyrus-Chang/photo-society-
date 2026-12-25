"""个人信息与蓝色工作台 E2E（Playwright + Edge，/api/v1 全部由本脚本模拟）。

运行前需有一个指向本仓库的 Vite dev server：
  AI_SERVICE_URL=http://127.0.0.1:9 npx vite --host 127.0.0.1 --port 5391
  python src/features/profile/__tests__/profile.e2e.py [base_url]
输出（截图/日志）写到系统临时目录，不落在仓库里。
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import traceback
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, Page

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5391"
OUT = Path(tempfile.mkdtemp(prefix="profile-e2e-"))
SESSION_KEY = "paishe.session.v1"

results: list[tuple[str, bool, str]] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f" — {detail}" if detail and not cond else ""))


def work(wid: str, title: str, index_status: str = "indexed") -> dict:
    return {
        "id": wid, "title": title, "imageUrl": f"/works/{wid}.jpg", "indexStatus": index_status,
        "photographerId": "ph-1", "photographerName": "林一", "photographerAvatar": "",
        "location": "西安 · 大雁塔", "city": "西安", "styles": ["蓝调"], "types": ["人像"],
        "shootDate": "2026-11-02", "canBook": True,
    }


def make_state(certified: bool = True) -> dict:
    return {
        "certified": certified,
        "photographer": {
            "id": "ph-1", "name": "林一", "city": "西安", "acceptingBookings": False,
            "timeZone": "Asia/Shanghai", "devices": ["索尼 A7M5"],
        } if certified else None,
        "portfolio": [work("wk-1", "钟楼夜色"), work("wk-2", "城墙晨雾", "pending")] if certified else [],
        "legacyWorks": [{"id": "lg-1", "title": "旧城河", "imageUrl": "/works/lg-1.jpg"}] if certified else [],
        "presentation": {"name": "林一", "city": "西安", "bio": "", "tags": [], "devices": [],
                         "avatar": "", "wallpaper": None},
        "patch_mode": "ok",
        "patch_status": 0,
        "upload_mode": "ok",
        "calls": [],
        "uploads": 0,
    }


def install(context, state: dict) -> None:
    def fulfill(route, status: int, payload=None):
        route.fulfill(status=status, content_type="application/json",
                      body=json.dumps(payload if payload is not None else {}))

    def handler(route, request):
        url = urlparse(request.url)
        if url.hostname not in ("127.0.0.1", "localhost"):
            # 外网字体/CDN 在国内网络可能整条超时，直接中止，别拖住 load 事件
            return route.abort()
        if not url.path.startswith("/api/v1"):
            return route.continue_()
        path = url.path[len("/api/v1"):]
        method = request.method
        state["calls"].append((method, path))
        body = {}
        try:
            body = json.loads(request.post_data) if request.post_data else {}
        except Exception:
            body = {}

        if path == "/session/me" and method == "GET":
            return fulfill(route, 200, {"id": "acc-1", "name": "林一", "demo": False,
                                        "photographerId": "ph-1" if state["certified"] else None})

        if path == "/me/studio" and method == "GET":
            if state.get("fail_studio"):
                return fulfill(route, 503, {"error": {"code": "UNAVAILABLE", "message": "服务暂时不可用，请稍后重试。"}})
            return fulfill(route, 200, {
                "photographer": state["photographer"], "canActivate": False, "slots": [],
                "portfolio": state["portfolio"], "legacyWorks": state["legacyWorks"],
                "stats": {"upcomingSlots": 0, "views": 3, "newInvites": 0},
            })

        if path == "/me/photographer" and method == "PATCH":
            mode = state["patch_mode"]
            if mode == "reject":
                return fulfill(route, 422, {"error": {"code": "INVALID_CITY", "message": "城市名称不合法"}})
            if mode == "server_error":
                return fulfill(route, 503, {"error": {"code": "UNAVAILABLE", "message": "服务暂不可用，请重试。"}})
            for key in ("city", "devices", "acceptingBookings"):
                if key in body:
                    state["photographer"][key] = body[key]
            return fulfill(route, 200, state["photographer"])

        if path == "/me/photographer/presentation":
            if method == "GET":
                return fulfill(route, 200, state["presentation"])
            if method == "PATCH":
                state["presentation"].update(body)
                return fulfill(route, 200, state["presentation"])

        if path == "/me/studio/certification":
            if method == "GET":
                return fulfill(route, 200, {"status": "not_applied"})
            if method == "POST":
                return fulfill(route, 200, {"status": "pending_review"})

        if path == "/me/uploads" and method == "POST":
            if state["upload_mode"] == "fail":
                return fulfill(route, 500, {"error": {"code": "STORAGE_DOWN", "message": "上传服务暂时不可用，请稍后重试。"}})
            state["uploads"] += 1
            return fulfill(route, 200, {"id": f"up-{state['uploads']}", "status": "awaiting_content"})

        if path.startswith("/me/uploads/") and path.endswith("/content") and method == "PUT":
            uid = path.split("/")[3]
            return fulfill(route, 200, {"id": uid, "status": "ready"})

        if path == "/me/works" and method == "POST":
            wid = f"wk-new-{len(state['portfolio']) + 1}"
            created = work(wid, body.get("title") or "未命名", "pending")
            created["photographerId"] = "ph-1"
            state["portfolio"] = [created] + state["portfolio"]
            return fulfill(route, 200, created)

        if path.startswith("/me/works/") and method == "DELETE":
            wid = path.split("/")[3]
            state["portfolio"] = [w for w in state["portfolio"] if w["id"] != wid]
            return fulfill(route, 200, {"ok": True})

        # 其它接口：给最小可用的空壳，避免页面因 404 弹错干扰断言
        if path == "/orders":
            return fulfill(route, 200, {"ok": True, "items": [], "nextCursor": None, "hasOrders": False})
        if path in ("/retouch/models", "/retouch/plans", "/retouch/jobs"):
            return fulfill(route, 200, [])
        if path == "/posts":
            return fulfill(route, 200, {"items": [], "nextCursor": None})
        if path.startswith("/portfolio/works"):
            return fulfill(route, 200, [])
        return fulfill(route, 200, {})

    context.route("**/*", handler)


def seed(context, certified: bool, name: str = "林一") -> None:
    session = {"authed": True, "name": name, "loginName": "linyi", "orderAccountId": "acc-1",
               "photographerId": "ph-1" if certified else "", "role": "photographer", "since": int(time.time() * 1000), "mbti": ""}
    context.add_init_script(
        "if (!localStorage.getItem('%s')) localStorage.setItem('%s', %s);" % (
            SESSION_KEY, SESSION_KEY, json.dumps(json.dumps(session)))
    )


def shot(page: Page, name: str) -> None:
    page.evaluate("Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))")
    page.screenshot(path=str(OUT / f"{name}.png"), full_page=True)


def scenario_uncertified(browser) -> None:
    state = make_state(certified=False)
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=False)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile?tab=photographer", wait_until="domcontentloaded")
    page.wait_for_selector("#profile-photographer-heading")
    check("未认证: 显示认证入口", page.get_by_text("当前账号还没有通过摄影师认证").count() > 0)
    check("未认证: 认证组件在场", page.locator("#certification-heading").count() > 0)
    page.wait_for_timeout(400)
    check("未认证: 摄影师资料位于工作台", "/studio/office?view=profile" in page.url)
    check("未认证: 不显示公开主页链接", page.get_by_text("查看公开主页").count() == 0)
    shot(page, "01-uncertified-photographer")

    page.goto(f"{BASE}/profile?tab=portfolio", wait_until="domcontentloaded")
    page.wait_for_selector("#profile-portfolio-heading")
    check("未认证: 作品集提示认证", page.get_by_text("摄影师认证通过后").count() > 0)
    check("未认证: 作品集不显示上传按钮", page.get_by_role("button", name="上传作品").count() == 0)
    shot(page, "02-uncertified-portfolio")

    page.goto(f"{BASE}/profile", wait_until="domcontentloaded")
    page.wait_for_selector(".profile-avatar-edit")
    check("未认证: 侧栏引导去认证", page.get_by_role("link", name="申请摄影师认证").count() > 0)
    page.goto(f"{BASE}/profile?tab=personalize", wait_until="domcontentloaded")
    page.wait_for_selector(".profile-avatar-edit")
    check("未认证: 个性化设置可用", page.get_by_role("button", name="选择壁纸").count() > 0)
    ctx.close()


def scenario_certified(browser) -> None:
    state = make_state()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=True)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile?tab=photographer", wait_until="domcontentloaded")
    page.wait_for_selector("#profile-photographer-heading")
    city = page.get_by_role("textbox", name="常驻城市")
    city.wait_for()
    check("已认证: 城市回填", city.input_value() == "西安", city.input_value())
    city.fill("成都")
    page.get_by_role("button", name="保存城市").click()
    page.locator(".pp-notice", has_text="已保存").wait_for()
    check("已认证: PATCH 城市", state["photographer"]["city"] == "成都", str(state["calls"]))
    check("已认证: 城市保存后为成都", city.input_value() == "成都")
    page.get_by_label("添加机型").fill("富士 X-T5")
    page.get_by_role("button", name="添加设备").click()
    page.locator(".pp-notice", has_text="已保存").wait_for()
    check("已认证: 设备追加", state["photographer"]["devices"] == ["索尼 A7M5", "富士 X-T5"], str(state["photographer"]["devices"]))
    check("已认证: 设备 chip 出现", page.locator(".pp-chips li", has_text="富士 X-T5").count() == 1)
    shot(page, "03-certified-photographer")

    page.reload()
    page.wait_for_selector("#profile-photographer-heading")
    page.get_by_role("textbox", name="常驻城市").wait_for()
    check("刷新: 城市持久化", page.get_by_role("textbox", name="常驻城市").input_value() == "成都", page.get_by_role("textbox", name="常驻城市").input_value())
    check("刷新: 设备持久化", page.locator(".pp-chips li", has_text="富士 X-T5").count() == 1)
    href = page.get_by_role("link", name="查看公开主页").get_attribute("href")
    check("已认证: 查看公开主页链接", href is not None and href.endswith("/photographers/ph-1"), str(href))
    check("已认证: 摄影师资料在工作台内", page.locator(".office .pp-panel").count() == 1)
    page.locator(".pp-chips li", has_text="富士 X-T5").get_by_role("button").click()
    page.locator(".pp-notice", has_text="已保存").wait_for()
    check("已认证: 移除设备", state["photographer"]["devices"] == ["索尼 A7M5"], str(state["photographer"]["devices"]))
    ctx.close()


def scenario_failures(browser) -> None:
    state = make_state()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=True)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile?tab=photographer", wait_until="domcontentloaded")
    page.wait_for_selector("#profile-photographer-heading")
    city = page.get_by_role("textbox", name="常驻城市")
    city.wait_for()

    state["patch_mode"] = "reject"
    city.fill("火星")
    page.get_by_role("button", name="保存城市").click()
    page.wait_for_selector("text=城市名称不合法")
    check("保存失败(422): 显示服务端原因", page.get_by_text("城市名称不合法").count() > 0)
    check("保存失败(422): 输入保留", city.input_value() == "火星", city.input_value())
    check("保存失败(422): 服务端未变", state["photographer"]["city"] == "西安")
    shot(page, "04-save-rejected")

    state["patch_mode"] = "server_error"
    page.get_by_role("button", name="保存城市").click()
    page.wait_for_selector("text=服务暂不可用，请重试。")
    check("保存失败(5xx): 对账回读", page.get_by_role("textbox", name="常驻城市").input_value() == "西安", page.get_by_role("textbox", name="常驻城市").input_value())
    check("保存失败(5xx): 展示错误", page.get_by_text("服务暂不可用，请重试。").count() > 0)
    shot(page, "05-save-ambiguous")

    state["patch_mode"] = "ok"
    # 载入失败 → 重试
    state["fail_studio"] = True
    page.reload()
    page.get_by_role("button", name="重新读取").first.wait_for()
    check("读取失败: 显示重试", page.get_by_role("button", name="重新读取").count() > 0, str(state["calls"][-3:]))
    ctx.close()


def scenario_portfolio(browser) -> None:
    state = make_state()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=True)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile?tab=portfolio", wait_until="domcontentloaded")
    page.wait_for_selector("#profile-portfolio-heading")
    page.wait_for_selector("text=钟楼夜色")
    check("作品集: 已发布列表", page.locator(".pf-grid .pf-item").count() == 3, str(page.locator(".pf-grid .pf-item").count()))
    check("作品集: 状态文案", page.get_by_text("等待加入搜索").count() == 1)
    check("作品集: 历史作品只读", page.get_by_text("已公开的历史作品").count() == 1)

    # 下架两步确认
    page.locator(".pf-item", has_text="钟楼夜色").get_by_role("button", name="下架 钟楼夜色").click()
    check("作品集: 确认文案", page.get_by_text("确认从公开主页下架？").count() == 1)
    page.get_by_role("button", name="确认下架").click()
    page.locator(".pf-notice", has_text="已下架《钟楼夜色》。").wait_for()
    check("作品集: 下架后移除", page.locator(".pf-item", has_text="钟楼夜色").count() == 0)
    check("作品集: DELETE 已发出", ("DELETE", "/me/works/wk-1") in state["calls"], str(state["calls"]))
    shot(page, "06-portfolio-hidden")

    # 上传弹窗：非法文件
    page.get_by_role("button", name="上传作品").click()
    page.wait_for_selector("#profile-upload-title")
    bad = OUT / "bad.txt"
    bad.write_text("not an image", encoding="utf-8")
    page.get_by_label("选择作品图片").set_input_files(str(bad))
    page.wait_for_selector(".pf-alert")
    check("上传: 非图片被拒绝", page.get_by_text("仅支持").count() > 0 or page.get_by_text("JPG").count() > 0)
    shot(page, "07-upload-invalid")
    # 非法项无法发布，先移出队列，否则弹窗不会自动关闭
    page.locator(".pf-upload-item", has_text="bad.txt").get_by_role("button", name="取消").click()
    page.wait_for_timeout(200)
    check("上传: 移除非法项", page.locator(".pf-upload-item").count() == 0, str(page.locator(".pf-upload-item").count()))

    # 上传弹窗：服务端失败 + 重试
    png = OUT / "ok.png"
    png.write_bytes(bytes.fromhex(
        "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
        "0000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"))
    state["upload_mode"] = "fail"
    page.get_by_label("选择作品图片").set_input_files(str(png))
    page.wait_for_selector(".pf-upload-item")
    check("上传: 选图后进入待上传", page.get_by_text("待上传").count() == 1)
    page.get_by_role("button", name="上传并发布").click()
    page.wait_for_selector("text=上传服务暂时不可用")
    check("上传: 服务端失败提示", page.get_by_text("上传服务暂时不可用").count() > 0)
    check("上传: 失败项有重试", page.get_by_role("button", name="重试").count() >= 1)
    shot(page, "08-upload-server-fail")

    state["upload_mode"] = "ok"
    page.get_by_role("button", name="上传并发布").click()
    page.wait_for_selector("#profile-upload-title", state="detached", timeout=15000)
    page.wait_for_selector("text=已发布")
    check("上传: 发布成功进入列表", page.locator(".pf-item").count() == 3, str(page.locator(".pf-item").count()))
    check("上传: 新作品出现", page.locator(".pf-item", has_text="ok").count() == 1)
    shot(page, "09-upload-published")
    ctx.close()


def scenario_personalize(browser) -> None:
    state = make_state()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=True)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile?tab=personalize", wait_until="domcontentloaded")
    page.wait_for_selector(".profile-avatar-edit")
    check("头像可直接编辑", page.get_by_role("button", name="更换头像").count() == 1)
    page.get_by_role("button", name="选择壁纸").click()
    page.wait_for_selector("#wp-title")
    page.locator(".wp-tile").first.click()
    page.get_by_role("button", name="好了").click()
    page.wait_for_timeout(500)
    check("个性化: PATCH presentation", state["presentation"]["wallpaper"] is not None, str(state["presentation"]))
    page.reload()
    page.wait_for_selector(".profile-avatar-edit")
    page.wait_for_timeout(400)
    page.get_by_role("button", name="选择壁纸").click()
    page.wait_for_selector(".wp-tile.is-active")
    check("刷新后壁纸保留", page.locator(".wp-tile.is-active").count() == 1)
    shot(page, "10-personalize-wallpaper")

    # 恢复默认
    page.get_by_role("button", name="恢复默认").click()
    page.wait_for_timeout(500)
    check("个性化: 恢复默认壁纸", state["presentation"]["wallpaper"] is None)
    ctx.close()


def scenario_tab_links(browser) -> None:
    state = make_state()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install(ctx, state)
    seed(ctx, certified=True)
    page = ctx.new_page()
    page.set_default_timeout(7000)
    page.goto(f"{BASE}/profile", wait_until="domcontentloaded")
    page.wait_for_selector(".profile-avatar-edit")
    check("个人页无重复标签", page.locator(".profile-page [role=tab]").count() == 0)
    check("作品集在个人资料下方", page.locator(".profile-form #portfolio").count() == 1)
    check("没有摄影师资料编辑器", page.locator(".pp-panel").count() == 0)
    page.goto(f"{BASE}/profile?tab=portfolio", wait_until="domcontentloaded")
    page.wait_for_selector("#portfolio")
    check("旧作品书签", page.url.endswith("#portfolio"), page.url)
    shot(page, "11-deeplink-portfolio")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(f"{BASE}/studio?view=assistant", wait_until="domcontentloaded")
    editor = page.get_by_label("与修图 Agent 聊天")
    editor.wait_for()
    check("只有修图对话", page.locator(".assistant-panel").count() == 0)
    shot(page, "12-studio")
    editor.fill("保留原片肤色")
    page.get_by_role("link", name="日程与档期").click()
    page.locator(".calendar").wait_for()
    page.get_by_label("下个月").click()
    page.locator(".month button:not(.adjacent)").nth(9).click()
    check("点击月历选中日期", page.locator(".month [aria-pressed=true]").inner_text().strip() == "10")
    shot(page, "13-calendar")
    page.get_by_role("link", name="Agent 工作台").click()
    check("切换后仍保留修图输入", editor.input_value() == "保留原片肤色")
    page.set_viewport_size({"width": 390, "height": 844})
    page.reload()
    editor.wait_for()
    shot(page, "14-mobile")
    page.get_by_role("link", name="日程与档期").click()
    page.locator(".calendar").wait_for()
    shot(page, "15-mobile-calendar")
    check("窄屏无横向溢出", page.locator(".main").evaluate("e=>e.scrollWidth <= e.clientWidth"))
    check("工作台无脚本异常", not errors, str(errors))
    ctx.close()


def main() -> int:
    print("output dir:", OUT)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", headless=True)
        try:
            for scenario in (scenario_uncertified, scenario_certified, scenario_failures,
                             scenario_portfolio, scenario_personalize, scenario_tab_links):
                print(f"\n== {scenario.__name__}")
                try:
                    scenario(browser)
                except Exception as exc:  # 单个场景失败不影响其余场景
                    check(scenario.__name__ + " 未抛异常", False, f"{type(exc).__name__}: {exc}")
                    traceback.print_exc()
                    try:
                        for ctx in browser.contexts:
                            if ctx.pages:
                                ctx.pages[-1].screenshot(path=str(OUT / f"error-{scenario.__name__}.png"), full_page=True)
                    except Exception:
                        pass
        finally:
            browser.close()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    for name, _, detail in failed:
        print("  FAILED:", name, detail)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
