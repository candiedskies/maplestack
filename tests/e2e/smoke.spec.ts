import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  BASE_URL,
  OWNER_EMAIL,
  OWNER_PASSWORD,
  STAFF_EMAIL,
  STAFF_PASSWORD,
  extractAuthLink,
  registerAndConfirmViaApi,
  seedStatsRefreshRateLimitError,
  waitForEmail,
} from './helpers';

test.describe.configure({ mode: 'serial' });

let ownerContext: BrowserContext;
let page: Page;
let staffContext: BrowserContext;

test.beforeAll(async ({ browser }) => {
  ownerContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  page = await ownerContext.newPage();
  staffContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await registerAndConfirmViaApi(staffContext, STAFF_EMAIL, STAFF_PASSWORD);
});

test.afterAll(async () => {
  await ownerContext?.close();
  await staffContext?.close();
});

function ownedCard(name: string) {
  return page.locator('.owned-card').filter({
    has: page.getByRole('heading', { name, exact: true }),
  });
}

test('public routes render at 1440 px and 390 px without horizontal overflow', async () => {
  const routes = [
    { path: '/', heading: 'Find your next Maple project.' },
    { path: '/resources', heading: 'The field kit.' },
    { path: '/toplist', heading: 'Find your next world.' },
    { path: '/privacy', heading: 'Your data, in plain words.' },
    { path: '/terms', heading: 'Fair rules for a shared map.' },
    { path: '/not-a-real-page', heading: 'This page is not on the map.' },
  ];

  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: width === 390 ? 844 : 900,
    });
    for (const route of routes) {
      const response = await page.goto(route.path, {
        waitUntil: 'networkidle',
      });
      expect(response?.status(), route.path).toBe(200);
      const heading = page.getByRole('heading', { level: 1 });
      await expect(heading).toBeVisible();
      await expect(heading).toContainText(route.heading);
      const layout = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        layout.scrollWidth,
        `${route.path} at ${width}px`,
      ).toBeLessThanOrEqual(layout.clientWidth + 1);
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
});

test('old /owners links redirect to /account and keep query tokens', async () => {
  await page.goto('/owners/confirm?token=legacy-token');
  await expect(page).toHaveURL(/\/account\/confirm\?token=legacy-token$/);
  await expect(
    page.getByRole('heading', { name: 'Link not valid' }),
  ).toBeVisible();

  await page.goto('/owners/reset?token=legacy-reset');
  await expect(page).toHaveURL(/\/account\/reset\?token=legacy-reset$/);
  await expect(
    page.getByRole('heading', { name: 'Choose a new password' }),
  ).toBeVisible();
});

test('theme toggle switches theme and persists after reload', async () => {
  await page.goto('/', { waitUntil: 'networkidle' });
  const toggle = page.getByRole('button', { name: 'Dark mode' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('project modal deep link opens and closes', async () => {
  await page.goto(`/?project=${encodeURIComponent('P0nk/Cosmic')}`, {
    waitUntil: 'networkidle',
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Cosmic', exact: true }),
  ).toBeVisible();
  expect(page.url()).toContain('project=P0nk%2FCosmic');

  await dialog.getByRole('button', { name: 'Close project details' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/project=/);
});

test('guest saves and launch progress persist locally', async () => {
  await page.goto(`/?project=${encodeURIComponent('P0nk/Cosmic')}`, {
    waitUntil: 'networkidle',
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Save Cosmic to My Stack' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Remove Cosmic from My Stack' }),
  ).toBeVisible();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(
    page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove Cosmic from My Stack' }),
  ).toBeVisible();

  await page.goto('/resources', { waitUntil: 'networkidle' });
  await page
    .getByRole('button', { name: 'Save Cosmic handbook & docs to My Stack' })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Remove Cosmic handbook & docs from My Stack',
    }),
  ).toBeVisible();
  const step = page.getByRole('button', {
    name: 'Mark as done: Choose a base',
  });
  await expect(step).not.toHaveAttribute('aria-disabled', 'true');
  await step.click();
  await expect(
    page.getByRole('button', { name: 'Mark as not done: Choose a base' }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.reload({ waitUntil: 'networkidle' });
  await expect(
    page.getByRole('button', {
      name: 'Remove Cosmic handbook & docs from My Stack',
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Mark as not done: Choose a base' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('sign-up and confirmation use the test mail sink and merge guest data', async () => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page
    .getByRole('group', { name: 'Account action' })
    .getByRole('button', { name: 'Create account' })
    .click();
  await page.locator('#owner-email').fill(OWNER_EMAIL);
  await page.locator('#owner-password').fill(OWNER_PASSWORD);
  await page
    .locator('form.auth-form')
    .getByRole('button', { name: 'Create account' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'One more step.' }),
  ).toBeVisible();

  const mail = await waitForEmail(OWNER_EMAIL, 'confirm');
  expect(mail.to).toBe(OWNER_EMAIL);
  await page.goto(extractAuthLink(mail, 'confirm'), {
    waitUntil: 'networkidle',
  });

  await expect(page).toHaveURL(/\/account$/);
  await expect(
    page.getByRole('heading', { name: 'Your worlds.' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'My account' })).toBeVisible();
  await expect(
    page
      .locator('.stack-panel')
      .filter({ has: page.getByRole('heading', { name: 'Saved projects' }) })
      .getByRole('link', { name: 'Cosmic', exact: true }),
  ).toBeVisible();

  const response = await page.request.get(`${BASE_URL}/api/account/state`);
  expect(response.status()).toBe(200);
  const state = (await response.json()) as {
    saved: { projects: string[]; resources: string[] };
    progress: string[];
  };
  expect(state.saved.projects).toContain('P0nk/Cosmic');
  expect(state.saved.resources).toContain('cosmic-handbook');
  expect(state.progress).toContain('pick-base');

  const local = await page.evaluate(() => ({
    saved: window.localStorage.getItem('maplestack.saved.v1'),
    progress: window.localStorage.getItem('maplestack.launchPath.v1'),
  }));
  expect(local).toEqual({ saved: null, progress: null });
});

test('user can sign out and sign in again', async () => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

  await page.locator('#owner-email').fill(OWNER_EMAIL);
  await page.locator('#owner-password').fill(OWNER_PASSWORD);
  await page
    .locator('form.auth-form')
    .getByRole('button', { name: 'Sign in' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Your worlds.' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'My account' })).toBeVisible();
});

test('owner can add and edit a listing', async () => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add a listing' }).click();
  const addDialog = page.getByRole('dialog');
  await expect(
    addDialog.getByRole('heading', { name: 'List your server' }),
  ).toBeVisible();
  await page.locator('#server-name').fill('Maple E2E Server');
  await page.locator('#server-website').fill('https://e2e-maple.example');
  await page.locator('#server-version').fill('v83');
  await page.locator('#server-rates').fill('1x EXP');
  await page
    .locator('#server-description')
    .fill('A calm end-to-end test server with friendly players.');
  await page.locator('#server-tags').fill('Classic, 1x, Social');
  await page.locator('#server-confirm').check();
  await addDialog.getByRole('button', { name: 'Add server' }).click();
  await expect(addDialog).toBeHidden();
  await expect(ownedCard('Maple E2E Server')).toBeVisible();
  await expect(
    page.getByText('Maple E2E Server was added and is live on the top list.'),
  ).toBeVisible();

  await ownedCard('Maple E2E Server')
    .getByRole('button', { name: 'Edit listing' })
    .click();
  const editDialog = page.getByRole('dialog');
  await expect(
    editDialog.getByRole('heading', { name: 'Edit your listing' }),
  ).toBeVisible();
  await page.locator('#server-name').fill('Maple E2E Server Edited');
  await page.locator('#server-rates').fill('2x EXP');
  await editDialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(editDialog).toBeHidden();
  await expect(ownedCard('Maple E2E Server Edited')).toBeVisible();
  await expect(
    page.getByText('Maple E2E Server Edited was updated.'),
  ).toBeVisible();
});

test('staff can hide and restore a listing', async () => {
  const staffPage = await staffContext.newPage();
  await staffPage.goto('/account', { waitUntil: 'networkidle' });
  await expect(
    staffPage.getByRole('heading', { name: 'Keep the index tidy.' }),
  ).toBeVisible();

  const staffCard = staffPage
    .locator('.moderation-panel .submission-card')
    .filter({
      has: staffPage.getByRole('heading', {
        name: 'Maple E2E Server Edited',
        exact: true,
      }),
    });
  await expect(staffCard).toBeVisible();
  await expect(staffCard.locator('.submission-status')).toHaveText('Visible');
  await staffCard.getByRole('button', { name: 'Hide' }).click();
  await expect(staffCard.locator('.submission-status')).toHaveText('Hidden');
  await expect(
    staffCard.getByRole('button', { name: 'Restore' }),
  ).toBeVisible();

  await page.goto('/account', { waitUntil: 'networkidle' });
  await expect(ownedCard('Maple E2E Server Edited')).toContainText(
    'Hidden by staff',
  );

  await staffCard.getByRole('button', { name: 'Restore' }).click();
  await expect(staffCard.locator('.submission-status')).toHaveText('Visible');
  await expect(staffCard.getByRole('button', { name: 'Hide' })).toBeVisible();

  await page.reload({ waitUntil: 'networkidle' });
  await expect(ownedCard('Maple E2E Server Edited')).not.toContainText(
    'Hidden by staff',
  );
  await staffPage.close();
});

test('staff sees the last GitHub stats refresh result and error', async () => {
  seedStatsRefreshRateLimitError();
  const staffPage = await staffContext.newPage();
  try {
    await staffPage.goto('/account', { waitUntil: 'networkidle' });
    await expect(
      staffPage.getByRole('heading', { name: 'Keep the index tidy.' }),
    ).toBeVisible();

    const discoveryPanel = staffPage.locator('.discovery-panel');
    await expect(
      discoveryPanel.getByRole('heading', { name: 'GitHub discoveries' }),
    ).toBeVisible();
    const statsStatus = discoveryPanel.locator('.stats-refresh-status');
    await expect(statsStatus).toContainText('GitHub stats refresh:');
    await expect(statsStatus).toContainText('Dec 20, 12:00 PM');
    await expect(statsStatus).toContainText('Failed');
    await expect(statsStatus).toContainText(
      '0 refreshed, 4 failed of 20 considered.',
    );
    await expect(statsStatus).toHaveClass(/has-error/);
    await expect(statsStatus.locator('.stats-refresh-error')).toHaveText(
      'Error: GitHub rate limit reached. Try again later or set GITHUB_TOKEN.',
    );
  } finally {
    await staffPage.close();
  }
});

test('owner submits a suggestion and staff reviews it', async () => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Suggest a project' }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('heading', { name: 'Suggest a project' }),
  ).toBeVisible();
  await page.locator('#submission-name').fill('E2E Maple Tool');
  await page.locator('#submission-repo').fill('e2e-org/maple-tool');
  await page
    .locator('#submission-summary')
    .fill('A small test project suggestion for staff review.');
  await page
    .locator('#submission-notes')
    .fill('Please review this end-to-end suggestion.');
  await dialog.getByRole('button', { name: 'Send suggestion' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText('Project suggestion sent for staff review.'),
  ).toBeVisible();

  const staffPage = await staffContext.newPage();
  await staffPage.goto('/account', { waitUntil: 'networkidle' });
  const moderationPanel = staffPage.locator('.moderation-panel').filter({
    has: staffPage.getByRole('heading', { name: 'Suggestions', exact: true }),
  });
  const moderationCard = moderationPanel.locator('.submission-card').filter({
    has: staffPage.getByRole('heading', { name: 'E2E Maple Tool' }),
  });
  await expect(moderationCard).toBeVisible();
  await expect(moderationCard).toContainText(OWNER_EMAIL);
  await moderationCard
    .getByLabel(/Note for the owner/)
    .fill('Looks useful. Approved for the next update.');
  await moderationCard.getByRole('button', { name: 'Approve' }).click();
  await expect(moderationCard).toBeHidden();

  await moderationPanel.getByRole('button', { name: 'Approved' }).click();
  const approvedCard = moderationPanel.locator('.submission-card').filter({
    has: staffPage.getByRole('heading', { name: 'E2E Maple Tool' }),
  });
  await expect(approvedCard.locator('.submission-status')).toHaveText(
    'Approved',
  );
  await expect(approvedCard).toContainText(
    'Looks useful. Approved for the next update.',
  );
  await staffPage.close();

  await page.goto('/account', { waitUntil: 'networkidle' });
  const ownerCard = page.locator('.submission-card').filter({
    has: page.getByRole('heading', { name: 'E2E Maple Tool' }),
  });
  await expect(ownerCard).toBeVisible();
  await expect(ownerCard.locator('.submission-status')).toHaveText('Approved');
  await expect(ownerCard).toContainText(
    'Looks useful. Approved for the next update.',
  );
});

test('owner can delete a listing', async () => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  const card = ownedCard('Maple E2E Server Edited');
  await card.getByRole('button', { name: 'Remove listing' }).click();
  const confirm = page.getByRole('group', {
    name: 'Confirm removing Maple E2E Server Edited',
  });
  await confirm.getByRole('button', { name: 'Yes, remove' }).click();
  await expect(page.getByText('Listing removed.')).toBeVisible();
  await expect(ownedCard('Maple E2E Server Edited')).toHaveCount(0);
});

test('owner can delete the account and its session ends', async () => {
  await page.goto('/account', { waitUntil: 'networkidle' });
  await page.locator('#settings-delete-password').fill(OWNER_PASSWORD);
  await page.locator('#settings-delete-confirm').fill('DELETE');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your account' }),
  ).toBeVisible();
  await expect(
    page.getByText('Your account and its data were deleted.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

  const response = await page.request.get(`${BASE_URL}/api/account/state`);
  expect(response.status()).toBe(401);
});

test('skip link, reduced motion and live status regions work', async () => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.keyboard.press('Tab');
  const skipLink = page.locator('.skip-link');
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
  await expect(page).toHaveURL(/#main$/);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await page.evaluate(() => {
    const pageElement = document.querySelector('.page');
    const card = document.querySelector('.project-card');
    if (!pageElement || !card) throw new Error('Expected page and card');
    const pageStyle = getComputedStyle(pageElement);
    const cardStyle = getComputedStyle(card);
    return {
      scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      pageAnimation: pageStyle.animationDuration,
      pageAnimationDelay: pageStyle.animationDelay,
      cardTransition: cardStyle.transitionDuration,
      cardTransitionDelay: cardStyle.transitionDelay,
    };
  });
  expect(reduced.scrollBehavior).toBe('auto');
  for (const duration of [reduced.pageAnimation, reduced.cardTransition]) {
    for (const part of duration.split(',')) {
      expect(parseFloat(part)).toBeLessThanOrEqual(1e-5);
    }
  }
  for (const delay of [
    reduced.pageAnimationDelay,
    reduced.cardTransitionDelay,
  ]) {
    for (const part of delay.split(',')) {
      expect(parseFloat(part)).toBe(0);
    }
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'smooth');

  let releaseAccount = () => {};
  const accountGate = new Promise<void>((resolve) => {
    releaseAccount = resolve;
  });
  await page.route('**/api/account/state', async (route) => {
    await accountGate;
    await route.continue();
  });
  await page.goto('/resources', { waitUntil: 'domcontentloaded' });
  const progressStatus = page.locator('.path-intro [role="status"]');
  await expect(progressStatus).toContainText('Loading your saved progress');
  releaseAccount();
  await expect(progressStatus).toContainText(
    'Progress is saved in this browser',
  );
  await page.unroute('**/api/account/state');

  let releaseToplist = () => {};
  const toplistGate = new Promise<void>((resolve) => {
    releaseToplist = resolve;
  });
  await page.route('**/api/toplist', async (route) => {
    await toplistGate;
    await route.continue();
  });
  await page.goto('/toplist', { waitUntil: 'domcontentloaded' });
  const loading = page.locator('.table-state[role="status"]');
  await expect(loading).toContainText('Loading the top list');
  releaseToplist();
  await expect(page.locator('[role="table"]')).toBeVisible();
  await page.unroute('**/api/toplist');

  await page
    .getByRole('button', { name: /^Vote for / })
    .first()
    .click();
  const toast = page.locator('.toast');
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('role', 'status');
  await expect(toast).toHaveAttribute('aria-live', 'polite');
  await expect(toast).toContainText('Vote counted for');
});
