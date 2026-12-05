# Testing conventions

## System under test (`sut`)

Use `sut` (system under test) for an instance created for the test when the name helps distinguish it from fixtures and dependencies, for example `const sut = new Cart(...)`. When testing an imported function, call it directly and name its output `result` or use a domain-specific name. The output is not the `sut`.

A Playwright page object drives the application; it is not itself under test. Name it for the screen it represents, such as `loginPage` in the example below.

## Page Object Model

Write Playwright E2E tests using the [Page Object Model](https://playwright.dev/docs/pom). Put page objects under the suite's `pages/` directory and keep `*.spec.ts` files in the suite. A page object represents a screen or a reusable part of one, not an entire scenario.

- Construct page objects with the `page` fixture supplied by Playwright for the current test. Do not share instances between tests.
- Define locators once, using `getByRole` with an accessible name or `getByLabel` where possible. Model reusable actions in user terms, such as `login`, rather than exposing a sequence of clicks to each spec.
- Keep test data, the order of actions, and outcome assertions in the spec. Use Playwright's retrying assertions instead of fixed waits. Expose a named locator when the spec needs to assert on it.
- Use relative navigation with the suite's configured `baseURL`. The login flow below illustrates the pattern; it does not imply that ophion has a `/login` route.

### Example: `pages/LoginPage.ts`

```ts
import type { Locator, Page } from '@playwright/test';

export class LoginPage {
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;

  constructor(private readonly page: Page) {
    this.emailInput = page.getByLabel('Email');
    this.passwordInput = page.getByLabel('Password');
    this.submitButton = page.getByRole('button', { name: 'Sign in' });
  }

  async goto() {
    await this.page.goto('/login');
  }

  async login(email: string, password: string) {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
  }
}
```

### Example: `tests/login.spec.ts`

```ts
import { expect, test } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

test('User can sign in', async ({ page }) => {
  const loginPage = new LoginPage(page);
  await loginPage.goto();

  await loginPage.login('user@example.com', 'secret123');

  await expect(page).toHaveURL('/dashboard');
});
```
