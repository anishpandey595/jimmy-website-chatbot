import { describe, expect, it, vi } from 'vitest';
import {
  isTargetInsideAnyContainer,
  resolveAdminVisibility,
  resolveHeaderConnectionBadge,
} from '../services/uiHelpers';

describe('resolveHeaderConnectionBadge (Top Header Status Pill)', () => {
  const baseInput = {
    isOnline: true,
    isAdmin: false,
    adminKaggleState: null,
    adminKaggleGpuTier: null,
    adminKaggleActiveModel: null,
    adminKaggleStage: null,
    userKaggleConnected: false,
    activeModelSource: 'admin' as const,
    activeModelProvider: 'gemini',
    isByokMode: false,
    isHostedConnected: true,
  };

  it.each([
    {
      label: 'Hosted connected shows emerald Hosted pill',
      overrides: {},
      expectedLabel: 'Hosted',
      expectedAction: 'keys',
      expectedStop: false,
    },
    {
      label: 'BYOK mode shows BYOK pill',
      overrides: { isByokMode: true, activeModelSource: 'byok' as const, isHostedConnected: false },
      expectedLabel: 'BYOK',
      expectedAction: 'keys',
      expectedStop: false,
    },
    {
      label: 'Guest / disconnected shows Local pill',
      overrides: { isHostedConnected: false, isByokMode: false },
      expectedLabel: 'Local',
      expectedAction: 'keys',
      expectedStop: false,
    },
    {
      label: 'Offline overrides everything with amber Offline pill',
      overrides: {
        isOnline: false,
        isAdmin: true,
        adminKaggleState: 'online' as const,
        userKaggleConnected: true,
      },
      expectedLabel: 'Offline',
      expectedAction: 'none',
      expectedStop: false,
    },
    {
      label: 'Personal Kaggle GPU active shows My Kaggle GPU',
      overrides: {
        userKaggleConnected: true,
        activeModelSource: 'user_kaggle' as const,
        activeModelProvider: 'kaggle',
      },
      expectedLabel: 'My Kaggle GPU',
      expectedAction: 'user_kaggle',
      expectedStop: false,
    },
    {
      label: 'Personal Kaggle GPU with active kaggle provider shows My Kaggle GPU',
      overrides: {
        userKaggleConnected: true,
        activeModelSource: 'byok' as const,
        activeModelProvider: 'kaggle',
      },
      expectedLabel: 'My Kaggle GPU',
      expectedAction: 'user_kaggle',
      expectedStop: false,
    },
    {
      label: 'Admin Shared Dual-T4 (Qwen3.8-27B) shows GPU Online • Dual-T4 with Stop',
      overrides: {
        isAdmin: true,
        adminKaggleState: 'online' as const,
        adminKaggleGpuTier: 'dual-t4',
        adminKaggleActiveModel: 'huihui_ai/Qwen3.8-abliterated:27b',
      },
      expectedLabel: 'GPU Online • Dual-T4',
      expectedAction: 'admin_gpu',
      expectedStop: true,
    },
    {
      label: 'Admin Shared Dual-T4 (Qwen3-Coder-30B) shows GPU Online • Dual-T4 with Stop',
      overrides: {
        isAdmin: true,
        adminKaggleState: 'online' as const,
        adminKaggleGpuTier: 'dual-t4',
        adminKaggleActiveModel: 'huihui_ai/qwen3-coder-abliterated:30b',
      },
      expectedLabel: 'GPU Online • Dual-T4',
      expectedAction: 'admin_gpu',
      expectedStop: true,
    },
    {
      label: 'Admin Shared 14B GPU shows GPU Online • 14B with Stop',
      overrides: {
        isAdmin: true,
        adminKaggleState: 'online' as const,
        adminKaggleGpuTier: 'single-t4',
        adminKaggleActiveModel: 'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M',
      },
      expectedLabel: 'GPU Online • 14B',
      expectedAction: 'admin_gpu',
      expectedStop: true,
    },
    {
      label: 'Admin Shared GPU starting shows stage label with Stop',
      overrides: {
        isAdmin: true,
        adminKaggleState: 'starting' as const,
        adminKaggleStage: 'Pulling Model',
      },
      expectedLabel: 'Pulling Model',
      expectedAction: 'admin_gpu',
      expectedStop: true,
    },
    {
      label: 'Admin Shared GPU stopping hides Stop button',
      overrides: {
        isAdmin: true,
        adminKaggleState: 'stopping' as const,
      },
      expectedLabel: 'GPU Stopping...',
      expectedAction: 'admin_gpu',
      expectedStop: false,
    },
    {
      label: 'Non-admin does not see Admin Shared GPU status pill',
      overrides: {
        isAdmin: false,
        adminKaggleState: 'online' as const,
        adminKaggleGpuTier: 'dual-t4',
      },
      expectedLabel: 'Hosted',
      expectedAction: 'keys',
      expectedStop: false,
    },
  ])('$label', ({ overrides, expectedLabel, expectedAction, expectedStop }) => {
    const badge = resolveHeaderConnectionBadge({ ...baseInput, ...overrides });
    expect(badge.label).toBe(expectedLabel);
    expect(badge.action).toBe(expectedAction);
    expect(badge.showStopButton).toBe(expectedStop);
  });
});

describe('resolveAdminVisibility (Super Admin + Delegated Admin resilience)', () => {
  it.each([
    {
      label: 'Update 2 super_admin role with explicit flags',
      user: { role: 'super_admin', isAdmin: true, isSuperAdmin: true },
      expected: { isAdmin: true, isSuperAdmin: true },
    },
    {
      label: 'super_admin role alone (without boolean flags) still shows Admin Panel',
      user: { role: 'super_admin' },
      expected: { isAdmin: true, isSuperAdmin: true },
    },
    {
      label: 'delegated admin role shows Admin Panel (not Super Admin)',
      user: { role: 'admin', isAdmin: true, isSuperAdmin: false },
      expected: { isAdmin: true, isSuperAdmin: false },
    },
    {
      label: 'legacy Update 1 admin role without booleans shows Admin Panel',
      user: { role: 'admin' },
      expected: { isAdmin: true, isSuperAdmin: false },
    },
    {
      label: 'normal user hides Admin Panel',
      user: { role: 'user', isAdmin: false, isSuperAdmin: false },
      expected: { isAdmin: false, isSuperAdmin: false },
    },
    {
      label: 'null/signed-out user hides Admin Panel',
      user: null,
      expected: { isAdmin: false, isSuperAdmin: false },
    },
    {
      label: 'undefined user hides Admin Panel',
      user: undefined,
      expected: { isAdmin: false, isSuperAdmin: false },
    },
  ])('$label', ({ user, expected }) => {
    expect(resolveAdminVisibility(user)).toEqual(expected);
  });
});

describe('isTargetInsideAnyContainer (Sidebar Popover Dual-Mount Ref Regression)', () => {
  it('recognizes click inside desktop popover even when mobile container is also mounted', () => {
    const desktopBtn = document.createElement('button');
    const desktopMenu = document.createElement('div');
    desktopMenu.appendChild(desktopBtn);

    const mobileMenu = document.createElement('div');
    const mobileBtn = document.createElement('button');
    mobileMenu.appendChild(mobileBtn);

    const onAction = vi.fn();
    desktopBtn.addEventListener('click', onAction);

    // Simulate the fixed outside-click handler checking BOTH desktop + mobile refs
    let menuOpen = true;
    const onOutside = (target: EventTarget | null) => {
      if (!isTargetInsideAnyContainer(target, [desktopMenu, mobileMenu])) {
        menuOpen = false;
      }
    };

    // Click inside DESKTOP popover: must NOT close on mousedown -> onClick fires!
    onOutside(desktopBtn);
    expect(menuOpen).toBe(true);
    desktopBtn.click();
    expect(onAction).toHaveBeenCalledTimes(1);

    // Click inside MOBILE popover: must NOT close on mousedown
    onOutside(mobileBtn);
    expect(menuOpen).toBe(true);

    // Click genuinely outside BOTH: closes popover
    const outsideEl = document.createElement('main');
    onOutside(outsideEl);
    expect(menuOpen).toBe(false);
  });

  it('reproduces why the old single-ref bug swallowed desktop clicks', () => {
    const desktopBtn = document.createElement('button');
    const desktopMenu = document.createElement('div');
    desktopMenu.appendChild(desktopBtn);

    const mobileMenu = document.createElement('div');
    // Old bug checked only mobileMenu (last mounted ref)!
    expect(isTargetInsideAnyContainer(desktopBtn, [mobileMenu])).toBe(false);
    // Fix checks both containers:
    expect(isTargetInsideAnyContainer(desktopBtn, [desktopMenu, mobileMenu])).toBe(true);
  });

  it('handles null targets and null/undefined refs safely', () => {
    const el = document.createElement('div');
    expect(isTargetInsideAnyContainer(null, [el])).toBe(false);
    expect(isTargetInsideAnyContainer(el, [null, undefined])).toBe(false);
    expect(isTargetInsideAnyContainer(el, [])).toBe(false);
  });

  it.each([
    { actionLabel: 'Switch to Day Mode', key: 'Enter' },
    { actionLabel: 'Sync to Drive', key: 'Enter' },
    { actionLabel: 'Restore from Drive', key: 'Enter' },
    { actionLabel: 'Voice & Speech', key: 'Enter' },
    { actionLabel: 'API Keys (BYOK)', key: 'Enter' },
    { actionLabel: 'My Kaggle GPU', key: 'Enter' },
    { actionLabel: 'Settings', key: 'Enter' },
    { actionLabel: 'Admin Panel', key: 'Enter' },
  ])('popover item "$actionLabel" executes callback on click/activation before closing', ({ actionLabel }) => {
    const container = document.createElement('div');
    const item = document.createElement('button');
    item.textContent = actionLabel;
    container.appendChild(item);

    const handler = vi.fn();
    let isOpen = true;
    item.addEventListener('click', () => {
      handler(actionLabel);
      isOpen = false;
    });

    // Outside-click handler must ignore clicks inside the container
    const outsideClickCheck = isTargetInsideAnyContainer(item, [container]);
    expect(outsideClickCheck).toBe(true);
    expect(isOpen).toBe(true);

    item.click();
    expect(handler).toHaveBeenCalledWith(actionLabel);
    expect(isOpen).toBe(false);
  });
});
