import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) => animation.effect?.getTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished),
    );
    await new Promise(requestAnimationFrame);
  });
}

async function audit(page: Page) {
  await settle(page);

  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();

  expect(
    violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target),
    })),
  ).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if ("value" in entry && entry.value !== 0)
          performance.mark("shift", { detail: entry.value });
      }
    }).observe({ type: "layout-shift", buffered: true });

    document.addEventListener("transitionstart", (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.dataset["slot"] === "navigation-menu-indicator" &&
        event.propertyName === "translate"
      )
        performance.mark("indicator");

      if (["translate", "scale", "transform"].includes(event.propertyName))
        performance.mark("movement");
    });
  });
});

function observeSheet() {
  document.addEventListener("transitionstart", ({ target, propertyName }) => {
    if (
      propertyName !== "translate" ||
      !(target instanceof HTMLElement) ||
      target.role !== "dialog"
    )
      return;

    const slide = target
      .getAnimations()
      .find(
        (animation) =>
          animation instanceof CSSTransition &&
          animation.transitionProperty === propertyName,
      );

    void slide?.finished.then(() => {
      const { top, bottom } = target.getBoundingClientRect();

      if (bottom === innerHeight) performance.mark("arrived");

      if (top >= innerHeight && getComputedStyle(target).opacity === "1")
        performance.mark("departed");
    });
  });
}

async function openPreview(page: Page, dark = false) {
  await page.goto("/preview");

  if (dark) {
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page).toHaveURL(/\/preview$/);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  }

  await page
    .locator("[data-slot=navigation-menu-indicator][data-visible]")
    .waitFor({ state: "attached" });
  await settle(page);
}

async function marks(page: Page, name: string) {
  return page.evaluate((key) => performance.getEntriesByName(key).length, name);
}

test("trade dialog stays centered and the page remains stable", async ({
  page,
}) => {
  await openPreview(page);
  const trigger = page.getByRole("button", { name: "Up 58¢" });
  const dialog = page.getByRole("dialog");

  await trigger.click();
  await expect(dialog).toBeVisible();
  await settle(page);

  const center = await dialog.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();

    return [x + width / 2, y + height / 2];
  });

  const viewport = page.viewportSize();

  if (!viewport) throw new Error("Missing viewport");

  expect(center).toEqual([viewport.width / 2, viewport.height / 2]);
  const review = dialog.getByRole("button", { name: "Review $25" });
  const box = await review.boundingBox();

  await review.hover();
  await settle(page);
  await expect(review).toHaveCSS("text-decoration-line", "none");
  expect(await review.boundingBox()).toEqual(box);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await settle(page);
  expect(await marks(page, "shift")).toBe(0);
});

test("cash presets keep the review label stationary", async ({ page }) => {
  await openPreview(page);
  await page.getByRole("button", { name: "Add cash" }).click();

  const dialog = page.getByRole("dialog");
  const review = dialog.getByRole("button", { name: /^Review/ });

  const labelLeft = () =>
    review.evaluate((button) => {
      const text = document
        .createTreeWalker(button, NodeFilter.SHOW_TEXT)
        .nextNode();

      if (!text) throw new Error("Missing review label");

      const range = document.createRange();

      range.selectNodeContents(text);

      return range.getBoundingClientRect().left;
    });

  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(review).toHaveAccessibleName("Review $100");
  await settle(page);

  const before = await labelLeft();

  await dialog.getByRole("button", { name: "$25", exact: true }).click();
  await expect(review).toHaveAccessibleName("Review $25");
  await settle(page);
  expect(await labelLeft()).toBe(before);
});

test("mobile trade sheet slides completely into and out of view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPreview(page, true);
  await page.evaluate(observeSheet);
  await page.getByRole("button", { name: "Down 42¢" }).click();
  await expect.poll(() => marks(page, "arrived")).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await settle(page);
  expect(await marks(page, "departed")).toBe(1);
  expect(await marks(page, "shift")).toBe(0);
});

test("keyboard navigation is immediate and pointer navigation moves the indicator", async ({
  page,
}) => {
  await openPreview(page);
  const live = page.getByRole("link", { name: "Live 5m" });
  await live.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/preview\/live$/);
  await expect(live).toHaveAttribute("aria-current", "page");
  await settle(page);
  expect(await marks(page, "movement")).toBe(0);
  await page.getByRole("link", { name: "Styles" }).click();
  await settle(page);
  expect(await marks(page, "indicator")).toBeGreaterThan(0);
});

test("reduced motion keeps sheet and tab changes stationary", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await openPreview(page);
  await page.getByRole("button", { name: "Up 58¢" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "Styles" }).click();
  await settle(page);
  expect(await marks(page, "movement")).toBe(0);
});

for (const dark of [false, true]) {
  test(
    "accessible markets, trade and styles in " + (dark ? "dark" : "light"),
    async ({ page }) => {
      const warnings: string[] = [];

      page.on("console", (message) => {
        if (
          /hydrat|didn't match|server rendered|react error #41[89]/i.test(
            message.text(),
          ) ||
          message.type() === "error"
        )
          warnings.push(message.text());
      });
      page.on("pageerror", (error) => warnings.push(error.message));
      await openPreview(page, dark);

      const badge = page.getByText("01:18", { exact: true });
      const banner = page.locator("section").filter({ has: badge });

      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });

        const background = await banner.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        );

        await expect(badge).toBeVisible();
        await expect(badge).not.toHaveCSS("background-color", background);
      }

      await audit(page);
      await page.getByRole("button", { name: "Up 58¢" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await audit(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await page.getByRole("link", { name: "Styles" }).click();
      await expect(page.getByRole("combobox")).toBeVisible();
      await audit(page);
      expect(warnings).toEqual([]);
    },
  );
}
