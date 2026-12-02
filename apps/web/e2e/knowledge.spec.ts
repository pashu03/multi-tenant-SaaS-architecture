import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { HANDBOOK_ID, mockKnowledgeApi } from "./knowledge-fixtures";

const PAGE = `/w/${WS_ID}/knowledge`;

test.describe("Knowledge Base", () => {
  test("upload a file: it shows processing, then becomes ready", async ({ page }) => {
    await mockApi(page);
    const state = await mockKnowledgeApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Knowledge Base", level: 1 })).toBeVisible();
    const list = page.getByRole("list", { name: "Documents" });
    await expect(list.getByText("Employee handbook")).toBeVisible();
    await expect(list.getByText("Search by meaning")).toBeVisible();

    await page.getByRole("button", { name: "Add document" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("knowledge-file-input").setInputFiles([
      { name: "q3-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") },
      { name: "virus.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") },
    ]);
    await expect(dialog.getByText(/Unsupported type/)).toBeVisible();
    await dialog.getByRole("button", { name: "Remove virus.exe" }).click();
    await dialog.getByText("Everyone in the workspace").click();
    await dialog.getByRole("switch", { name: "Allow AI processing" }).click();
    await dialog.getByLabel("Title (optional)").fill("Q3 plan");
    await dialog.getByRole("button", { name: /^Upload/ }).click();
    await expect(dialog).toBeHidden();
    expect(state.uploads).toEqual([{ title: "Q3 plan", visibility: "workspace", ai_allowed: "false", filename: "q3-plan.pdf" }]);

    const row = list.getByRole("button", { name: "Open Q3 plan" });
    await expect(row.getByText("Processing")).toBeVisible();
    await expect(row.getByText("Ready")).toBeVisible({ timeout: 10_000 });
    await expect(row.getByText("AI off")).toBeVisible();
  });

  test("import a web page, with URL errors shown on the field", async ({ page }) => {
    await mockApi(page);
    await mockKnowledgeApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Add document" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Web page" }).click();
    await dialog.getByLabel("Page URL").fill("http://169.254.169.254/latest");
    await dialog.getByRole("button", { name: "Import page" }).click();
    await expect(dialog.getByText("only https:// URLs are allowed")).toBeVisible();
    await dialog.getByLabel("Page URL").fill("https://docs.example.com/handbook");
    await dialog.getByLabel("Title (optional)").fill("Public handbook");
    await dialog.getByRole("button", { name: "Import page" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Open Public handbook" })).toBeVisible();
  });

  test("document detail: change visibility and AI processing, see passages", async ({ page }) => {
    await mockApi(page);
    const state = await mockKnowledgeApi(page);
    await page.goto(`${PAGE}?doc=${HANDBOOK_ID}`);
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Employee handbook" })).toBeVisible();
    await expect(sheet.getByText("Refunds are issued within 14 days of purchase.")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Download original" })).toBeVisible();

    await sheet.getByRole("switch", { name: "Allow AI processing" }).click();
    await expect(page.getByText("AI processing off: embeddings removed")).toBeVisible();
    await sheet.getByRole("combobox", { name: "Who can see it" }).click();
    await page.getByRole("option", { name: "Only me" }).click();
    await expect(page.getByText("Now private to you")).toBeVisible();
    expect(state.patches).toEqual([
      { id: HANDBOOK_ID, body: { ai_allowed: false } },
      { id: HANDBOOK_ID, body: { visibility: "private" } },
    ]);
    await expect(sheet.getByText("Keyword only")).toBeVisible();
  });

  test("ask with citations that open the source passage", async ({ page }) => {
    await mockApi(page);
    const state = await mockKnowledgeApi(page);
    await page.goto(PAGE);
    await page.getByRole("tab", { name: "Ask your documents" }).click();
    await page.getByLabel("Your question").fill("What is the refund policy?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const answer = page.getByRole("article", { name: "Answer" });
    await expect(answer.getByText("within 14 days")).toBeVisible();
    expect(state.asks).toEqual([{ question: "What is the refund policy?" }]);

    await answer.getByRole("button", { name: "Source 2: Employee handbook, Page 4" }).click();
    const popover = page.getByRole("dialog").filter({ hasText: "refunded pro rata" });
    await expect(popover.getByText("Annual plans are refunded pro rata for unused months.")).toBeVisible();
    await popover.getByRole("button", { name: "Open document" }).click();
    await expect(page).toHaveURL(new RegExp(`doc=${HANDBOOK_ID}`));
    await expect(page.getByRole("heading", { name: "Employee handbook" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByLabel("Your question").fill("What is the weather tomorrow?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.getByText("No relevant passages found")).toBeVisible();
  });
});
