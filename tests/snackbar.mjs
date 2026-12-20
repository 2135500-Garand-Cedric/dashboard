export async function chooseSnackbar(page, name) {
  await page.locator('dialog[aria-labelledby="snackbar-question"]')
    .getByRole("button", { name, exact: true })
    .click();
}
