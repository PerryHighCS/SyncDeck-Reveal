/*
 * RevealIframeSync
 * Lightweight Reveal.js plugin for iframe-hosted instructor/student synchronization via postMessage.
 *
 * Usage:
 * <script src="https://unpkg.com/reveal.js@5/dist/reveal.js"></script>
 * <script src="../js/chalkboard/chalkboard.js"></script>
 * <script src="js/reveal-iframe-sync.js"></script>
 * <script>
 * Reveal.initialize({
 *   plugins: [ RevealChalkboard, RevealIframeSync ].filter(Boolean),
 *   iframeSync: {
 *     deckId: '2d-arrays',          // optional logical deck id
 *     hostOrigin: '*',              // recommended: exact host origin in production
 *     allowedOrigins: ['*'],        // origins accepted for inbound commands
 *   }
 * });
 *
 * Role note:
 * The plugin always starts in 'standalone' mode until a host message or
 * RevealIframeSyncAPI.setRole(...) explicitly promotes it to 'student' or
 * 'instructor'. This avoids exposing managed-role UI in unmanaged contexts.
 * </script>
 */

(function () {
  const IFRAME_SYNC_VERSION = '2.2.0';
  const NAV_LOCK_STYLE_ID = 'reveal-iframe-sync-nav-lock-styles';

  const DEFAULTS = {
    deckId: null,
    hostOrigin: '*',
    allowedOrigins: ['*'],
    messageType: 'reveal-sync',
    autoAnnounceReady: true,
    devMode: false,
    studentCanNavigateBack: true,
    studentCanNavigateForward: false,
    activityPreloadLookaheadSlides: 2,
    lastFragmentIndicator: true,
  };

  function normalizeOrigin(origin) {
    return origin || '*';
  }

  function isAllowedOrigin(origin, allowedOrigins) {
    if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return false;
    if (allowedOrigins.includes('*')) return true;
    return allowedOrigins.includes(origin);
  }

  function buildMessage(ctx, action, payload) {
    return {
      type: ctx.config.messageType,
      version: IFRAME_SYNC_VERSION,
      action,
      deckId: ctx.config.deckId,
      role: ctx.state.role,
      source: 'reveal-iframe-sync',
      ts: Date.now(),
      payload: payload || {},
    };
  }

  function safePostToParent(ctx, action, payload) {
    if (!window.parent || window.parent === window) return;
    const message = buildMessage(ctx, action, payload);
    window.parent.postMessage(message, normalizeOrigin(ctx.config.hostOrigin));
  }

  function normalizePresentationTitle(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  function getPresentationMetadata() {
    const title = normalizePresentationTitle(document.title);
    if (!title) return {};
    return { title };
  }

  function emitMetadata(ctx, options) {
    const metadata = getPresentationMetadata();
    const dedupeKey = JSON.stringify({
      role: ctx.state.role,
      payload: metadata,
    });
    const force = !!options?.force;
    const hasMetadata = Object.keys(metadata).length > 0;

    if (!hasMetadata && !force) return metadata;

    if (!force && dedupeKey === ctx.state.lastPublishedMetadata) return metadata;

    ctx.state.lastPublishedMetadata = dedupeKey;
    safePostToParent(ctx, 'metadata', metadata);
    return metadata;
  }

  function debugLog(...args) {
    void args;
  }

  function readDevModeQueryFlag() {
    try {
      const params = new URLSearchParams(window.location.search);
      const value = params.get('devmode') ?? params.get('syncdeckDevMode');
      if (value == null) return false;
      const normalized = String(value).trim().toLowerCase();
      return normalized === '' || normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
    } catch {
      return false;
    }
  }

  function isDevModeEnabled(ctx) {
    return !!ctx?.config?.devMode || readDevModeQueryFlag();
  }

  function logPreloadDebug(ctx, label, details) {
    if (!isDevModeEnabled(ctx)) return;
    console.log('[RevealIframeSync]', label, details);
  }

  function describeElement(element) {
    if (!(element instanceof Element)) return null;
    return {
      tag: element.tagName,
      id: element.id || null,
      className: typeof element.className === 'string' ? element.className : null,
      ariaLabel: element.getAttribute?.('aria-label') || null,
    };
  }

  function ensureNavLockStyles() {
    if (document.getElementById(NAV_LOCK_STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = NAV_LOCK_STYLE_ID;
    style.textContent = `
      .reveal .controls .navigate-left.disabled,
      .reveal .controls .navigate-right.disabled,
      .reveal .controls .navigate-up.disabled,
      .reveal .controls .navigate-down.disabled,
      .reveal .controls .navigate-left[aria-disabled="true"],
      .reveal .controls .navigate-right[aria-disabled="true"],
      .reveal .controls .navigate-up[aria-disabled="true"],
      .reveal .controls .navigate-down[aria-disabled="true"] {
        animation: none !important;
      }

      .reveal .controls .navigate-left.disabled.highlight,
      .reveal .controls .navigate-right.disabled.highlight,
      .reveal .controls .navigate-up.disabled.highlight,
      .reveal .controls .navigate-down.disabled.highlight,
      .reveal .controls .navigate-left[aria-disabled="true"].highlight,
      .reveal .controls .navigate-right[aria-disabled="true"].highlight,
      .reveal .controls .navigate-up[aria-disabled="true"].highlight,
      .reveal .controls .navigate-down[aria-disabled="true"].highlight {
        animation: none !important;
      }

      .reveal .controls [data-syncdeck-blocked="true"] {
        opacity: 0.18 !important;
        filter: saturate(0) !important;
        transform: none !important;
      }

      .reveal .controls [data-syncdeck-blocked="true"].highlight,
      .reveal .controls [data-syncdeck-blocked="true"].fragmented,
      .reveal .controls [data-syncdeck-blocked="true"].enabled {
        animation: none !important;
        opacity: 0.18 !important;
      }

      .reveal .controls [data-syncdeck-visible="false"] {
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }

      .reveal .controls [data-syncdeck-visible="true"] {
        visibility: visible !important;
        opacity: 1 !important;
      }

      .reveal .controls .navigate-left,
      .reveal .controls .navigate-right,
      .reveal .controls .navigate-up,
      .reveal .controls .navigate-down {
        transition: opacity 240ms ease;
      }

      .reveal .fragment.syncdeck-suppressed-future {
        opacity: 0 !important;
        visibility: hidden !important;
      }

      .syncdeck-fragment-boundary-cue {
        position: fixed;
        right: 18px;
        bottom: 42px;
        z-index: 2147483000;
        width: 45px;
        height: 12px;
        background:
          radial-gradient(circle, rgba(0, 0, 0, 0.82) 0 3.2px, rgba(255, 255, 255, 0.92) 3.7px 5.2px, transparent 5.7px)
          0 50% / 15px 12px repeat-x;
        filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.42));
        opacity: 0;
        visibility: hidden;
        transform: translateY(2px);
        transition: opacity 180ms ease, transform 180ms ease, visibility 180ms ease;
        pointer-events: none;
        user-select: none;
      }

      .syncdeck-fragment-boundary-cue[data-syncdeck-visible="true"] {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
      }

      .syncdeck-fragment-boundary-cue[data-syncdeck-complete="true"] {
        background:
          radial-gradient(circle, #f2c94c 0 3px, rgba(0, 0, 0, 0.82) 3.5px 4.5px, rgba(255, 255, 255, 0.9) 5px 5.8px, transparent 6.2px)
          0 50% / 15px 12px repeat-x;
      }

      @media (prefers-reduced-motion: reduce) {
        .syncdeck-fragment-boundary-cue {
          transition: none;
        }
      }
    `;

    document.head.appendChild(style);
  }

  function currentDeckState(deck) {
    return {
      revealState: deck.getState(),
      indices: deck.getIndices(),
      paused: !!deck.isPaused?.(),
      // Reflect the custom storyboard strip state rather than Reveal's native
      // grid overview (which is always suppressed in this setup).
      overview: document.body.classList.contains('storyboard-open'),
    };
  }

  function normalizeIndices(indices) {
    return {
      h: Number(indices?.h ?? 0),
      v: Number(indices?.v ?? 0),
      f: Number(indices?.f ?? -1),
    };
  }

  function normalizeBoundaryIndices(indices) {
    const next = normalizeIndices(indices);
    return {
      h: next.h,
      v: 0,
      f: -1,
    };
  }

  function compareIndices(a, b) {
    const left = normalizeIndices(a);
    const right = normalizeIndices(b);

    if (left.h !== right.h) return left.h - right.h;
    if (left.v !== right.v) return left.v - right.v;
    return left.f - right.f;
  }

  function isSupportedRole(role) {
    return role === 'student' || role === 'instructor' || role === 'standalone';
  }

  function resetBoundaryState(ctx) {
    ctx.state.studentMaxIndices = titleSlideBoundary();
    ctx.state.hasExplicitBoundary = false;
    ctx.state.boundaryIsLocal = false;
    ctx.state.exactStudentMaxIndices = null;
    ctx.state.lastAllowedStudentIndices = titleSlideBoundary();
    ctx.state.topSlideFragmentsByH = {};
    ctx.state.releaseStartH = null;
    ctx.state.releaseEndH = null;
    window.dispatchEvent(new CustomEvent('reveal-storyboard-boundary-update', {
      detail: { indices: getStudentBoundary(ctx) },
    }));
  }

  function applyRoleChange(ctx, role, readyReason) {
    if (!isSupportedRole(role)) return false;

    if (ctx.state.standaloneControlRefreshTimer) {
      clearTimeout(ctx.state.standaloneControlRefreshTimer);
      ctx.state.standaloneControlRefreshTimer = null;
    }

    ctx.state.role = role;
    ctx.state.pauseLockedByHost = false;
    applyPauseLockUi(ctx);

    if (ctx.state.role === 'student') {
      // Reset boundary to title slide when demoting to student.
      resetBoundaryState(ctx);
      // Prevent student from drawing on the chalkboard canvas.
      callChalkboard(ctx, 'configure', [{ readOnly: true }]);
    } else if (ctx.state.role === 'standalone') {
      // Solo mode should not retain host-controlled student boundaries.
      resetBoundaryState(ctx);
      // Standalone decks should regain full chalkboard control immediately.
      callChalkboard(ctx, 'configure', [{ readOnly: false }]);
    } else if (ctx.state.role === 'instructor') {
      // Instructor role must also keep chalkboard input unrestricted.
      callChalkboard(ctx, 'configure', [{ readOnly: false }]);
    }

    // Update navigation controls to reflect new role.
    updateNavigationControls(ctx);
    safePostToParent(ctx, 'roleChanged', { role: ctx.state.role });
    announceReady(ctx, readyReason);
    emitActivityRequestForCurrentSlide(ctx);
    const preloadPayload = buildFutureActivityPreloadPayload(ctx);
    emitActivityPreloadRequest(ctx, preloadPayload);
    emitActivityBundlePreloadRequest(ctx, preloadPayload);

    if (canBroadcastChalkboard(ctx)) {
      // Broadcast the current drawing state immediately so the host can
      // relay it onward when this role can author chalkboard state.
      // Covers both first load and reloads —
      // when sessionStorage is configured the plugin restores its drawings
      // before setRole arrives, so downstream views get re-synced automatically.
      const cbApi = chalkboardApi();
      if (cbApi) {
        safePostToParent(ctx, 'chalkboardState', { storage: cbApi.getData() });
      }
    }

    return true;
  }

  function getRoleCapabilities(ctx) {
    const isInstructor = ctx.state.role === 'instructor';
    const isStandalone = ctx.state.role === 'standalone';
    return {
      canNavigateBack: (isInstructor || isStandalone) ? true : !!ctx.config.studentCanNavigateBack,
      canNavigateForward: (isInstructor || isStandalone) ? true : !!ctx.config.studentCanNavigateForward,
    };
  }

  function canBroadcastChalkboard(ctx) {
    return ctx.state.role === 'instructor' || ctx.state.role === 'standalone';
  }

  function getStudentBoundary(ctx) {
    if (!ctx.state.studentMaxIndices) return null;
    if (ctx.state.role !== 'student' && !ctx.state.hasExplicitBoundary) return null;
    return normalizeBoundaryIndices(ctx.state.studentMaxIndices);
  }

  function getDirectionalRoutes(deck) {
    const routes = (typeof deck.availableRoutes === 'function')
      ? (deck.availableRoutes() || {})
      : {};
    return {
      hasLeft: !!routes.left,
      hasRight: !!routes.right,
      hasUp: !!routes.up,
      hasDown: !!routes.down,
    };
  }

  function topLevelSlideHasVerticalChildren(h) {
    const topLevelSlides = document.querySelectorAll('.reveal .slides > section');
    const topLevelSlide = topLevelSlides[Number(h)];
    if (!topLevelSlide) return false;
    return !!topLevelSlide.querySelector(':scope > section');
  }

  function getSlideElement(indices) {
    const current = normalizeIndices(indices);
    const topLevelSlides = document.querySelectorAll('.reveal .slides > section');
    const topLevelSlide = topLevelSlides[Number(current.h)];
    if (!topLevelSlide) return null;

    const childSlides = topLevelSlide.querySelectorAll(':scope > section');
    if (!childSlides.length) return topLevelSlide;
    return childSlides[Math.max(0, Math.min(childSlides.length - 1, Number(current.v)))] || null;
  }

  function parseActivityOptions(rawOptions) {
    if (typeof rawOptions !== 'string' || rawOptions.trim() === '') {
      return {};
    }

    try {
      const parsed = JSON.parse(rawOptions);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      return parsed;
    } catch {
      return {};
    }
  }

  function normalizeActivityTrigger(rawTrigger) {
    if (typeof rawTrigger !== 'string') {
      return 'slide-enter';
    }

    const trimmedTrigger = rawTrigger.trim();
    return trimmedTrigger || 'slide-enter';
  }

  function normalizeActivityPreloadLookahead(rawValue) {
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value <= 0) {
      return 0;
    }

    return Math.floor(value);
  }

  function buildActivityRequestPayload(slide, indices) {
    if (!(slide instanceof Element)) return null;

    const activityId = slide.getAttribute('data-activity-id');
    if (typeof activityId !== 'string' || activityId.trim() === '') {
      return null;
    }

    const resolvedIndices = normalizeIndices(indices);
    const explicitInstanceKey = slide.getAttribute('data-activity-instance-key');
    const instanceKey = typeof explicitInstanceKey === 'string' && explicitInstanceKey.trim() !== ''
      ? explicitInstanceKey.trim()
      : `${activityId.trim()}:${resolvedIndices.h}:${resolvedIndices.v}`;

    return {
      activityId: activityId.trim(),
      indices: resolvedIndices,
      instanceKey,
      activityOptions: parseActivityOptions(slide.getAttribute('data-activity-options')),
      trigger: normalizeActivityTrigger(slide.getAttribute('data-activity-trigger')),
    };
  }

  function collectRequestInstanceKeys(request) {
    if (!request) return [];

    const stackRequests = Array.isArray(request.stackRequests) ? request.stackRequests : [];
    return [
      request.instanceKey,
      ...stackRequests.map((entry) => entry.instanceKey),
    ].filter((value) => typeof value === 'string' && value !== '');
  }

  function getActivityRequestForSlideIndices(indices, options) {
    const resolvedIndices = normalizeIndices(indices);
    const resolvedOptions = options || {};
    const slide = resolvedOptions.slide || getSlideElement(resolvedIndices);
    const primaryRequest = buildActivityRequestPayload(slide, resolvedIndices);
    if (!primaryRequest) return null;

    const topLevelSlides = document.querySelectorAll('.reveal .slides > section');
    const topLevelSlide = topLevelSlides[resolvedIndices.h];
    const childSlides = Array.from(topLevelSlide?.querySelectorAll(':scope > section') || []);
    if (!childSlides.length) {
      return primaryRequest;
    }

    const stackRequests = childSlides
      .map((slide, childIndex) => buildActivityRequestPayload(slide, {
        h: resolvedIndices.h,
        v: childIndex,
        f: childIndex === resolvedIndices.v ? resolvedIndices.f : -1,
      }))
      .filter((request) => request && request.instanceKey !== primaryRequest.instanceKey);

    if (!stackRequests.length) {
      return primaryRequest;
    }

    return {
      ...primaryRequest,
      stackRequests,
    };
  }

  function getActivityRequestForCurrentSlide(ctx) {
    const currentIndices = normalizeIndices(ctx.deck.getIndices());
    const currentSlide = ctx.deck.getCurrentSlide?.() || getSlideElement(currentIndices);
    return getActivityRequestForSlideIndices(currentIndices, { slide: currentSlide });
  }

  function emitActivityRequestForCurrentSlide(ctx) {
    if (ctx.state.role === 'student') return false;

    const payload = getActivityRequestForCurrentSlide(ctx);
    if (!payload) return false;

    safePostToParent(ctx, 'activityRequest', payload);
    return true;
  }

  function stepIndicesNextSlide(indices) {
    const current = normalizeIndices(indices);
    const topLevelSlideCount = getTopLevelSlideCount();
    if (topLevelSlideCount <= 0) return null;

    const childSlideCount = getChildSlideCount(current.h);
    if (childSlideCount > 0 && current.v < childSlideCount - 1) {
      return { h: current.h, v: current.v + 1, f: -1 };
    }

    if (current.h >= topLevelSlideCount - 1) {
      return null;
    }

    return {
      h: current.h + 1,
      v: 0,
      f: -1,
    };
  }

  function collectFutureActivityRequests(ctx, lookaheadSlides) {
    if (lookaheadSlides <= 0) return [];

    const seenInstanceKeys = new Set(collectRequestInstanceKeys(getActivityRequestForCurrentSlide(ctx)));
    const requests = [];
    let cursor = normalizeIndices(ctx.deck.getIndices());

    for (let index = 0; index < lookaheadSlides; index += 1) {
      cursor = stepIndicesNextSlide(cursor);
      if (!cursor) break;

      const request = getActivityRequestForSlideIndices(cursor);
      if (!request) continue;

      if (seenInstanceKeys.has(request.instanceKey)) {
        collectRequestInstanceKeys(request).forEach((key) => {
          seenInstanceKeys.add(key);
        });
        continue;
      }

      requests.push(request);
      collectRequestInstanceKeys(request).forEach((key) => {
        seenInstanceKeys.add(key);
      });
    }

    return requests;
  }

  function buildFutureActivityPreloadPayload(ctx) {
    const lookaheadSlides = normalizeActivityPreloadLookahead(ctx.config.activityPreloadLookaheadSlides);
    if (lookaheadSlides <= 0) return null;

    const requests = collectFutureActivityRequests(ctx, lookaheadSlides);
    if (!requests.length) return null;

    return {
      indices: normalizeIndices(ctx.deck.getIndices()),
      lookaheadSlides,
      requests,
    };
  }

  function emitActivityPreloadRequest(ctx, payload) {
    if (ctx.state.role === 'student') return false;
    if (!payload) return false;
    safePostToParent(ctx, 'activityPreloadRequest', payload);
    logPreloadDebug(ctx, 'preload:request', {
      action: 'activityPreloadRequest',
      role: ctx.state.role,
      payload,
    });
    return true;
  }

  function emitActivityBundlePreloadRequest(ctx, payload) {
    if (!payload) return false;
    safePostToParent(ctx, 'activityBundlePreloadRequest', payload);
    logPreloadDebug(ctx, 'preload:request', {
      action: 'activityBundlePreloadRequest',
      role: ctx.state.role,
      payload,
    });
    return true;
  }

  function getTopLevelSlideCount() {
    return document.querySelectorAll('.reveal .slides > section').length;
  }

  function getChildSlideCount(h) {
    const topLevelSlides = document.querySelectorAll('.reveal .slides > section');
    const topLevelSlide = topLevelSlides[Number(h)];
    if (!topLevelSlide) return 0;
    return topLevelSlide.querySelectorAll(':scope > section').length;
  }

  function getFragmentCount(indices) {
    const slide = getSlideElement(indices);
    if (!slide) return 0;
    // Count fragment steps, not elements: fragments sharing a
    // data-fragment-index reveal together as a single step.
    const steps = new Set();
    let unindexed = 0;
    slide.querySelectorAll('.fragment').forEach((fragment) => {
      const index = fragment.getAttribute('data-fragment-index');
      if (index === null || index === '') unindexed += 1;
      else steps.add(index);
    });
    return steps.size + unindexed;
  }

  function buildFragmentBoundaryPayload(ctx) {
    const indices = normalizeIndices(ctx.deck.getIndices());
    const fragmentCount = getFragmentCount(indices);
    const hasFragments = fragmentCount > 0;
    const fragmentIndex = hasFragments
      ? Math.max(-1, Math.min(fragmentCount - 1, indices.f))
      : -1;

    return {
      role: ctx.state.role,
      indices,
      hasFragments,
      fragmentIndex,
      fragmentCount,
      visibleFragmentCount: hasFragments ? Math.max(0, fragmentIndex + 1) : 0,
      beforeFirstFragment: hasFragments && fragmentIndex < 0,
      atFirstFragment: hasFragments && fragmentIndex === 0,
      atLastFragment: hasFragments && fragmentIndex >= fragmentCount - 1,
      nextWillChangeSlide: !hasFragments || fragmentIndex >= fragmentCount - 1,
    };
  }

  function ensureFragmentBoundaryCue(ctx) {
    if (ctx.state.fragmentBoundaryCueEl?.isConnected) return ctx.state.fragmentBoundaryCueEl;

    const cue = document.createElement('div');
    cue.className = 'syncdeck-fragment-boundary-cue';
    cue.setAttribute('data-syncdeck-fragment-boundary-cue', 'true');
    cue.setAttribute('data-syncdeck-visible', 'false');
    cue.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cue);
    ctx.state.fragmentBoundaryCueEl = cue;
    return cue;
  }

  function updateFragmentBoundaryState(ctx, options) {
    const detail = buildFragmentBoundaryPayload(ctx);
    const indicatorEnabled = ctx.config.lastFragmentIndicator !== false;
    const shouldShowCue = indicatorEnabled
      && detail.hasFragments;
    const cue = indicatorEnabled ? ensureFragmentBoundaryCue(ctx) : ctx.state.fragmentBoundaryCueEl;

    document.body?.setAttribute('data-syncdeck-fragment-boundary', detail.atLastFragment ? 'last' : 'none');
    document.body?.setAttribute('data-syncdeck-last-fragment', detail.atLastFragment ? 'true' : 'false');

    if (cue) {
      cue.setAttribute('data-syncdeck-visible', shouldShowCue ? 'true' : 'false');
      cue.setAttribute('data-syncdeck-complete', detail.atLastFragment ? 'true' : 'false');
      cue.setAttribute('aria-hidden', 'true');
    }

    const signature = JSON.stringify(detail);
    if (options?.force || signature !== ctx.state.lastFragmentBoundarySignature) {
      ctx.state.lastFragmentBoundarySignature = signature;
      window.dispatchEvent(new CustomEvent('syncdeck-fragment-boundary-change', { detail }));
    }

    return detail;
  }

  function stepIndicesNext(indices) {
    const current = normalizeIndices(indices);
    const fragmentCount = getFragmentCount(current);
    if (current.f < fragmentCount - 1) {
      return { h: current.h, v: current.v, f: current.f + 1 };
    }

    const childSlideCount = getChildSlideCount(current.h);
    if (childSlideCount > 0 && current.v < childSlideCount - 1) {
      return { h: current.h, v: current.v + 1, f: -1 };
    }

    return {
      h: Math.min(getTopLevelSlideCount() - 1, current.h + 1),
      v: 0,
      f: -1,
    };
  }

  function stepIndicesPrev(indices) {
    const current = normalizeIndices(indices);
    if (current.f > -1) {
      return { h: current.h, v: current.v, f: current.f - 1 };
    }

    const childSlideCount = getChildSlideCount(current.h);
    if (childSlideCount > 0 && current.v > 0) {
      const prevV = current.v - 1;
      return {
        h: current.h,
        v: prevV,
        f: getFragmentCount({ h: current.h, v: prevV, f: -1 }) - 1,
      };
    }

    if (current.h <= 0) {
      return { h: 0, v: 0, f: -1 };
    }

    const prevH = current.h - 1;
    const prevChildCount = getChildSlideCount(prevH);
    const prevV = prevChildCount > 0 ? prevChildCount - 1 : 0;
    return {
      h: prevH,
      v: prevV,
      f: getFragmentCount({ h: prevH, v: prevV, f: -1 }) - 1,
    };
  }

  function revealAllFragmentsIndexForSlide(indices) {
    const slide = getSlideElement(indices);
    if (!slide) return -1;
    const fragments = slide.querySelectorAll('.fragment');
    return fragments.length ? fragments.length - 1 : -1;
  }

  function hasExplicitHorizontalReleaseRange(ctx) {
    if (ctx.state.role !== 'student' || !ctx.state.hasExplicitBoundary) {
      return false;
    }
    if (!Number.isFinite(ctx.state.releaseStartH) || !Number.isFinite(ctx.state.releaseEndH)) {
      return false;
    }
    return Number(ctx.state.releaseStartH) !== Number(ctx.state.releaseEndH);
  }

  function isStudentReleasedFlatSlide(ctx, indices) {
    const current = normalizeIndices(indices);
    if (ctx.state.role !== 'student' || current.v !== 0) {
      return false;
    }
    if (!hasExplicitHorizontalReleaseRange(ctx)) {
      return false;
    }

    const startH = Math.min(Number(ctx.state.releaseStartH), Number(ctx.state.releaseEndH));
    const endH = Math.max(Number(ctx.state.releaseStartH), Number(ctx.state.releaseEndH));
    if (current.h < startH || current.h > endH) {
      return false;
    }

    const exactBoundary = exactTopSlideBoundary(ctx);
    return !(exactBoundary && exactBoundary.h === current.h);
  }

  function normalizeStudentVisibleIndices(ctx, indices) {
    const current = normalizeIndices(indices);
    if (ctx.state.role !== 'student') {
      return current;
    }

    if (current.v > 0) {
      return {
        h: current.h,
        v: current.v,
        f: revealAllFragmentsIndexForSlide(current),
      };
    }

    if (isStudentReleasedFlatSlide(ctx, current)) {
      return {
        h: current.h,
        v: current.v,
        f: revealAllFragmentsIndexForSlide(current),
      };
    }

    return current;
  }

  function rememberTopSlideFragment(ctx, indices) {
    const current = normalizeIndices(indices ?? ctx.deck.getIndices());
    if (current.v !== 0) return;
    if (!topLevelSlideHasVerticalChildren(current.h)) return;
    ctx.state.topSlideFragmentsByH[current.h] = current.f;
  }

  function resolveTopSlideReturnFragment(ctx, h) {
    const exactBoundary = exactTopSlideBoundary(ctx);
    if (exactBoundary && exactBoundary.h === Number(h)) {
      return exactBoundary.f;
    }

    const remembered = ctx.state.topSlideFragmentsByH?.[Number(h)];
    return Number.isFinite(Number(remembered)) ? Number(remembered) : -1;
  }

  function suppressFutureFragmentsOnSlide(slide, currentFragmentIndex) {
    if (!slide) return;
    const fragments = Array.from(slide.querySelectorAll('.fragment'));
    fragments.forEach((fragment, index) => {
      const shouldSuppress = index > Number(currentFragmentIndex) && !fragment.classList.contains('visible');
      fragment.classList.toggle('syncdeck-suppressed-future', shouldSuppress);
    });
  }

  function clearSuppressedFutureFragments(scope) {
    const root = scope || document;
    root.querySelectorAll('.syncdeck-suppressed-future').forEach((fragment) => {
      fragment.classList.remove('syncdeck-suppressed-future');
    });
  }

  function hasForwardFragmentStep(deck) {
    const currentSlide = deck.getCurrentSlide?.();
    if (!currentSlide) return false;
    return !!currentSlide.querySelector('.fragment:not(.visible)');
  }

  function hasBackwardFragmentStep(deck) {
    const current = normalizeIndices(deck.getIndices());
    return current.f > -1;
  }

  function exactTopSlideBoundary(ctx) {
    const exactBoundary = ctx.state.exactStudentMaxIndices
      ? normalizeIndices(ctx.state.exactStudentMaxIndices)
      : null;
    if (!exactBoundary) return null;
    return exactBoundary.v === 0 ? exactBoundary : null;
  }

  function canAdvanceRightWithinHF(ctx, nav) {
    if (isStudentReleasedFlatSlide(ctx, nav.current)) return false;
    if (!hasForwardFragmentStep(ctx.deck)) return false;
    if (nav.current.v !== 0) return false;

    const exactBoundary = exactTopSlideBoundary(ctx);
    if (!exactBoundary) return true;
    if (nav.current.h !== exactBoundary.h) return true;

    return nav.current.f < exactBoundary.f;
  }

  function canRewindLeftWithinHF(ctx, nav) {
    if (isStudentReleasedFlatSlide(ctx, nav.current)) return false;
    if (!hasBackwardFragmentStep(ctx.deck)) return false;
    if (!nav.canGoBack) return false;
    return nav.current.v === 0;
  }

  function moveVertical(ctx, direction) {
    const current = normalizeIndices(ctx.deck.getIndices());
    const routes = getDirectionalRoutes(ctx.deck);
    const canMoveVertically = direction === 'up' ? routes.hasUp : routes.hasDown;

    debugLog(() => ['verticalMethod:start', {
      methodName: direction,
      role: ctx.state.role,
      current,
      routes,
      canMoveVertically,
      activeElement: describeElement(document.activeElement),
    }]);
    if (ctx.state.role === 'student') {
      const nav = buildNavigationStatus(ctx);
      if (!(direction === 'up' ? nav.canGoUp : nav.canGoDown)) {
        debugLog(() => ['verticalMethod:block', { methodName: direction, nav }]);
        return undefined;
      }
    }

    if (!canMoveVertically) {
      debugLog(() => ['verticalMethod:noRoute', { methodName: direction, current, routes }]);
      return undefined;
    }

    if (direction === 'down' && current.v === 0) {
      rememberTopSlideFragment(ctx, current);
      suppressFutureFragmentsOnSlide(ctx.deck.getCurrentSlide?.(), current.f);
    }

    const targetV = direction === 'up' ? current.v - 1 : current.v + 1;
    const targetF = targetV === 0
      ? resolveTopSlideReturnFragment(ctx, current.h)
      : (ctx.state.role === 'student'
        ? revealAllFragmentsIndexForSlide({ h: current.h, v: targetV, f: -1 })
        : -1);

    if (targetV === 0) {
      clearSuppressedFutureFragments();
    }

    debugLog(() => ['verticalMethod:slide', {
      methodName: direction,
      from: current,
      to: { h: current.h, v: targetV, f: targetF },
    }]);
    return ctx.deck.slide?.(current.h, targetV, targetF);
  }

  function moveHorizontal(ctx, direction) {
    const current = normalizeIndices(ctx.deck.getIndices());
    const routes = getDirectionalRoutes(ctx.deck);
    const hasHorizontalRoute = direction === 'left' ? routes.hasLeft : routes.hasRight;
    const hasFragmentStep = direction === 'left'
      ? hasBackwardFragmentStep(ctx.deck)
      : hasForwardFragmentStep(ctx.deck);

    debugLog(() => ['horizontalMethod:start', {
      methodName: direction,
      role: ctx.state.role,
      current,
      routes,
      hasHorizontalRoute,
      hasFragmentStep,
      activeElement: describeElement(document.activeElement),
    }]);

    if (ctx.state.role === 'student') {
      const nav = buildNavigationStatus(ctx);
      if (direction === 'left') {
        if (canRewindLeftWithinHF(ctx, nav)) {
          const target = { h: current.h, v: current.v, f: current.f - 1 };
          debugLog(() => ['horizontalMethod:studentPrevFragment', { from: current, to: target, nav }]);
          return ctx.deck.slide?.(target.h, target.v, target.f);
        }
        if (nav.canGoLeft && hasHorizontalRoute) {
          const target = normalizeStudentVisibleIndices(ctx, { h: current.h - 1, v: 0, f: -1 });
          debugLog(() => ['horizontalMethod:studentSlideHorizontal', { from: current, to: target, nav }]);
          return ctx.deck.slide?.(target.h, target.v, target.f);
        }
        debugLog(() => ['horizontalMethod:studentBlocked', { methodName: direction, nav, current }]);
        return undefined;
      }

      if (canAdvanceRightWithinHF(ctx, nav)) {
        const target = { h: current.h, v: current.v, f: current.f + 1 };
        debugLog(() => ['horizontalMethod:studentNextFragment', { from: current, to: target, nav }]);
        return ctx.deck.slide?.(target.h, target.v, target.f);
      }
      if (nav.canGoRight && hasHorizontalRoute) {
        const target = normalizeStudentVisibleIndices(ctx, { h: current.h + 1, v: 0, f: -1 });
        debugLog(() => ['horizontalMethod:studentSlideHorizontal', { from: current, to: target, nav }]);
        return ctx.deck.slide?.(target.h, target.v, target.f);
      }
      debugLog(() => ['horizontalMethod:studentBlocked', { methodName: direction, nav, current }]);
      return undefined;
    }

    if (direction === 'left' && hasFragmentStep) {
      const target = { h: current.h, v: current.v, f: current.f - 1 };
      debugLog(() => ['horizontalMethod:prevFragment', { from: current, to: target }]);
      return ctx.deck.slide?.(target.h, target.v, target.f);
    }

    if (direction === 'right' && hasFragmentStep) {
      const target = { h: current.h, v: current.v, f: current.f + 1 };
      debugLog(() => ['horizontalMethod:nextFragment', { from: current, to: target }]);
      return ctx.deck.slide?.(target.h, target.v, target.f);
    }

    if (hasHorizontalRoute) {
      const target = { h: direction === 'left' ? current.h - 1 : current.h + 1, v: 0, f: -1 };
      debugLog(() => ['horizontalMethod:slideHorizontal', { from: current, to: target }]);
      return ctx.deck.slide?.(target.h, target.v, target.f);
    }

    debugLog(() => ['horizontalMethod:blocked', { methodName: direction, current, routes }]);
    return undefined;
  }

  function isPastForwardBoundary(ctx, indices) {
    const current = normalizeIndices(indices);
    const boundary = getStudentBoundary(ctx);
    if (!boundary) return false;
    if (current.h > boundary.h) return true;
    if (current.h < boundary.h) return false;
    if (current.v > 0) return false;

    const exactBoundary = exactTopSlideBoundary(ctx);
    if (exactBoundary && current.v === 0 && current.f > exactBoundary.f) {
      return true;
    }

    return false;
  }

  function isPastRequestedBoundary(indices, requestedBoundary) {
    const current = normalizeIndices(indices);
    const requested = normalizeIndices(requestedBoundary);

    if (current.h > requested.h) return true;
    if (current.h < requested.h) return false;
    if (current.v > 0) return false;

    return requested.v === 0 && current.v === 0 && current.f > requested.f;
  }

  function buildReleasedRegion(ctx) {
    // releaseStartH/releaseEndH stay null until a boundary is captured or
    // explicitly applied. Only emit a released region when the iframe is
    // actively tracking a student boundary (student follow mode or an explicit
    // boundary).
    const hasActiveReleasedRegion = ctx.state.role === 'student' || ctx.state.hasExplicitBoundary;
    if (!hasActiveReleasedRegion) {
      return null;
    }

    if (!Number.isFinite(ctx.state.releaseStartH) || !Number.isFinite(ctx.state.releaseEndH)) {
      return null;
    }

    return {
      startH: ctx.state.releaseStartH,
      endH: ctx.state.releaseEndH,
    };
  }

  function buildNavigationStatus(ctx) {
    const current = normalizeIndices(ctx.deck.getIndices());
    const roleCaps = getRoleCapabilities(ctx);
    const studentBoundary = getStudentBoundary(ctx);
    const exactStudentBoundary = exactTopSlideBoundary(ctx);
    const routes = getDirectionalRoutes(ctx.deck);

    let minIndices = null;
    let maxIndices = null;

    // For students, the boundary acts as a hard max. If back nav is disabled,
    // that same boundary also acts as an effective min (cannot move away from it).
    if (ctx.state.role === 'student' && studentBoundary) {
      if (!roleCaps.canNavigateForward || ctx.state.hasExplicitBoundary) {
        maxIndices = studentBoundary;
      }
      if (!roleCaps.canNavigateBack) {
        minIndices = studentBoundary;
      }
    }

    const inFollowInstructorMode = !ctx.state.hasExplicitBoundary;
    const allowBackward = roleCaps.canNavigateBack;
    const canAdvanceToExactBoundary = !!(
      exactStudentBoundary
      && current.h === exactStudentBoundary.h
      && current.v === 0
      && current.f < exactStudentBoundary.f
    );
    const canMoveForwardWithinReleasedRegion = !!(
      studentBoundary
      && current.h < studentBoundary.h
    );
    const canProgressForwardHF = ctx.state.role === 'student'
      ? (
        canAdvanceToExactBoundary
        || canMoveForwardWithinReleasedRegion
      )
      : false;
    const allowForwardTraversal = ctx.state.role === 'student'
      ? (
        ctx.state.hasExplicitBoundary
        || roleCaps.canNavigateForward
        || canAdvanceToExactBoundary
        || canMoveForwardWithinReleasedRegion
      )
      : roleCaps.canNavigateForward;
    const hasBackwardFragment = hasBackwardFragmentStep(ctx.deck);
    const hasForwardFragment = hasForwardFragmentStep(ctx.deck);

    // Treat back as generic previous progression. Forward is split:
    // `canGoForward` is semantic h.f progress toward the released instructor
    // position, while `canGoDown` remains the local vertical-stack signal.
    let canGoBack = allowBackward && (routes.hasLeft || routes.hasUp || hasBackwardFragment);
    let canGoForward = ctx.state.role === 'student'
      ? canProgressForwardHF
      : (allowForwardTraversal && (routes.hasRight || routes.hasDown || hasForwardFragment));
    let canGoLeft = allowBackward && routes.hasLeft;
    let canGoRight = allowForwardTraversal && routes.hasRight;
    let canGoUp = allowBackward && routes.hasUp;
    let canGoDown = ctx.state.role === 'student'
      ? routes.hasDown
      : (allowForwardTraversal && routes.hasDown);

    if (ctx.state.role === 'student' && studentBoundary) {
      const boundaryH = studentBoundary.h;

      if (minIndices) {
        if (current.h < boundaryH) {
          canGoBack = false;
          canGoLeft = false;
          canGoUp = false;
        } else if (current.h === boundaryH) {
          canGoBack = canGoBack && (routes.hasUp || hasBackwardFragment);
          canGoLeft = false;
          canGoUp = canGoUp && routes.hasUp;
        }
      }

      if (maxIndices) {
        if (current.h > boundaryH) {
          canGoForward = false;
          canGoRight = false;
          canGoDown = false;
        } else if (current.h === boundaryH) {
          canGoForward = false;
          canGoRight = false;
          canGoDown = routes.hasDown;

          if (current.v === 0) {
            const canAdvanceTopFragments = hasForwardFragment
              && (!exactStudentBoundary || current.f < exactStudentBoundary.f);
            canGoForward = canAdvanceTopFragments;
          }
        }
      }

      if (inFollowInstructorMode && maxIndices && current.h >= boundaryH && !exactStudentBoundary) {
        canGoRight = false;
        if (current.h > boundaryH) {
          canGoForward = false;
          canGoDown = false;
        }
      }

      if (exactStudentBoundary && current.h === exactStudentBoundary.h && current.v === 0) {
        if (current.f >= exactStudentBoundary.f) {
          canGoForward = false;
        }
      }
    }

    return {
      current,
      minIndices,
      maxIndices,
      canGoBack,
      canGoForward,
      canGoLeft,
      canGoRight,
      canGoUp,
      canGoDown,
    };
  }

  function updateNavigationControls(ctx) {
    ensureNavLockStyles();
    updateFragmentBoundaryState(ctx);

    const nav = buildNavigationStatus(ctx);
    const isUnrestricted = ctx.state.role === 'instructor' || ctx.state.role === 'standalone';
    debugLog(() => ['updateNavigationControls', {
      role: ctx.state.role,
      current: nav.current,
      canGoLeft: nav.canGoLeft,
      canGoRight: nav.canGoRight,
      canGoUp: nav.canGoUp,
      canGoDown: nav.canGoDown,
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
      isUnrestricted,
    }]);

    const applyArrowLocks = () => {
      const controls = document.querySelector('.reveal .controls');
      if (!controls) return;

      const isStudent = ctx.state.role === 'student';
      const allowRightShortcut = nav.canGoRight || (isStudent
        ? canAdvanceRightWithinHF(ctx, nav)
        : (nav.canGoForward && hasForwardFragmentStep(ctx.deck)));
      const allowLeftShortcut = nav.canGoLeft || (isStudent
        ? canRewindLeftWithinHF(ctx, nav)
        : (nav.canGoBack && hasBackwardFragmentStep(ctx.deck)));
      const blockForward = isStudent && !allowRightShortcut;
      const blockBack = isStudent && !allowLeftShortcut;
      const blockUp = isStudent && !nav.canGoUp;
      const blockDown = isStudent && !nav.canGoDown;
      const showRight = allowRightShortcut;
      const showLeft = allowLeftShortcut;
      const showUp = nav.canGoUp;
      const showDown = nav.canGoDown;

      const rightButton = controls.querySelector('.navigate-right');
      const leftButton = controls.querySelector('.navigate-left');
      const upButton = controls.querySelector('.navigate-up');
      const downButton = controls.querySelector('.navigate-down');

      if (rightButton) {
        rightButton.setAttribute('aria-disabled', blockForward ? 'true' : 'false');
        rightButton.setAttribute('data-syncdeck-blocked', blockForward ? 'true' : 'false');
        rightButton.setAttribute('data-syncdeck-visible', showRight ? 'true' : 'false');
        rightButton.style.pointerEvents = blockForward || !showRight ? 'none' : '';
        rightButton.style.opacity = blockForward ? '0.18' : '';
        rightButton.classList.toggle('disabled', blockForward);
        rightButton.classList.toggle('enabled', !blockForward);
        if (blockForward) {
          rightButton.classList.remove('highlight');
          rightButton.classList.remove('fragmented');
        }
      }

      if (leftButton) {
        leftButton.setAttribute('aria-disabled', blockBack ? 'true' : 'false');
        leftButton.setAttribute('data-syncdeck-blocked', blockBack ? 'true' : 'false');
        leftButton.setAttribute('data-syncdeck-visible', showLeft ? 'true' : 'false');
        leftButton.style.pointerEvents = blockBack || !showLeft ? 'none' : '';
        leftButton.style.opacity = blockBack ? '0.18' : '';
        leftButton.classList.toggle('disabled', blockBack);
        leftButton.classList.toggle('enabled', !blockBack);
        if (blockBack) {
          leftButton.classList.remove('highlight');
          leftButton.classList.remove('fragmented');
        }
      }

      if (upButton) {
        upButton.setAttribute('aria-disabled', blockUp ? 'true' : 'false');
        upButton.setAttribute('data-syncdeck-blocked', blockUp ? 'true' : 'false');
        upButton.setAttribute('data-syncdeck-visible', showUp ? 'true' : 'false');
        upButton.style.pointerEvents = blockUp || !showUp ? 'none' : '';
        upButton.style.opacity = blockUp ? '0.18' : '';
        upButton.classList.toggle('disabled', blockUp);
        upButton.classList.toggle('enabled', !blockUp);
        if (blockUp) {
          upButton.classList.remove('highlight');
          upButton.classList.remove('fragmented');
        }
      }

      if (downButton) {
        downButton.setAttribute('aria-disabled', blockDown ? 'true' : 'false');
        downButton.setAttribute('data-syncdeck-blocked', blockDown ? 'true' : 'false');
        downButton.setAttribute('data-syncdeck-visible', showDown ? 'true' : 'false');
        downButton.style.pointerEvents = blockDown || !showDown ? 'none' : '';
        downButton.style.opacity = blockDown ? '0.18' : '';
        downButton.classList.toggle('disabled', blockDown);
        downButton.classList.toggle('enabled', !blockDown);
        if (blockDown) {
          downButton.classList.remove('highlight');
          downButton.classList.remove('fragmented');
        }
      }
    };

    // For instructors and standalone mode, enable all navigation.
    if (isUnrestricted) {
      ctx.deck.configure({
        // Keep Reveal's built-in keyboard shortcuts for unrestricted roles.
        // Arrow keys are still intercepted by the runtime in capture phase.
        keyboard: true,
        touch: true,
      });
      applyArrowLocks();
      requestAnimationFrame(applyArrowLocks);
      return;
    }

    // For students, enable navigation methods only for allowed directions.
    ctx.deck.configure({
      // Directional keys are owned by the runtime's capture-phase interceptors,
      // not Reveal's built-in keyboard map.
      keyboard: false,

      // Enable touch if any horizontal or vertical navigation is permitted.
      touch: nav.canGoBack || nav.canGoForward || nav.canGoUp || nav.canGoDown,

      // Disable built-in grid overview for students to prevent viewing all slides
      // at once (bypasses boundary controls). Students use custom storyboard instead.
      overview: false,
    });

    applyArrowLocks();
    requestAnimationFrame(applyArrowLocks);
  }

  function scheduleStandaloneControlRefresh(ctx, delayMs) {
    if (ctx.state.standaloneControlRefreshTimer) {
      clearTimeout(ctx.state.standaloneControlRefreshTimer);
      ctx.state.standaloneControlRefreshTimer = null;
    }

    if (ctx.state.role !== 'standalone') return;

    ctx.state.standaloneControlRefreshTimer = window.setTimeout(() => {
      ctx.state.standaloneControlRefreshTimer = null;
      if (ctx.state.role !== 'standalone') return;
      updateNavigationControls(ctx);
    }, Number.isFinite(Number(delayMs)) ? Number(delayMs) : 1000);
  }

  function buildSyncStatusPayload(ctx, reason) {
    return {
      reason: reason || 'status',
      role: ctx.state.role,
      capabilities: getRoleCapabilities(ctx),
      studentBoundary: getStudentBoundary(ctx),
      releasedRegion: buildReleasedRegion(ctx),
      navigation: buildNavigationStatus(ctx),
      // True when this iframe set the boundary locally (via the storyboard
      // boundary button) rather than receiving it from the host. Lets the
      // storyboard skip forward-navigation restrictions for the acting instructor.
      boundaryIsLocal: !!ctx.state.boundaryIsLocal,
      ...currentDeckState(ctx.deck),
    };
  }

  function emitLocalStatusEvent(ctx, reason) {
    window.dispatchEvent(new CustomEvent('reveal-iframesync-status', {
      detail: buildSyncStatusPayload(ctx, reason || 'localUpdate'),
    }));
  }

  function announceReady(ctx, reason) {
    const status = buildSyncStatusPayload(ctx, reason || 'init');
    safePostToParent(ctx, 'ready', status);
    emitMetadata(ctx);
    emitLocalStatusEvent(ctx, reason || 'init');
  }

  function wireMetadataObserver(ctx) {
    const publishMetadata = () => emitMetadata(ctx);
    if (typeof MutationObserver !== 'function') {
      window.addEventListener('load', publishMetadata);
      ctx.cleanup.push(() => window.removeEventListener('load', publishMetadata));
      return;
    }

    let titleObserver = null;

    function disconnectTitleObserver() {
      if (!titleObserver) return;
      titleObserver.disconnect();
      titleObserver = null;
    }

    function observeTitleElement() {
      disconnectTitleObserver();

      const titleEl = document.querySelector('head > title');
      if (!titleEl) return;

      titleObserver = new MutationObserver(() => {
        publishMetadata();
      });

      titleObserver.observe(titleEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }

    if (document.head) {
      const headObserver = new MutationObserver((mutations) => {
        const titleChanged = mutations.some((mutation) => {
          if (mutation.type !== 'childList') return false;

          return [...mutation.addedNodes, ...mutation.removedNodes].some((node) => (
            node.nodeType === Node.ELEMENT_NODE
            && node.nodeName === 'TITLE'
          ));
        });

        if (!titleChanged) return;

        observeTitleElement();
        publishMetadata();
      });

      headObserver.observe(document.head, {
        childList: true,
      });
      observeTitleElement();
      ctx.cleanup.push(() => {
        headObserver.disconnect();
        disconnectTitleObserver();
      });
    }

    window.addEventListener('load', publishMetadata);
    ctx.cleanup.push(() => window.removeEventListener('load', publishMetadata));
  }

  function ensurePauseOverlay(ctx) {
    if (ctx.state.pauseOverlayEl) return ctx.state.pauseOverlayEl;

    const overlay = document.createElement('div');
    overlay.setAttribute('data-reveal-sync-pause-overlay', 'true');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'display:none',
      'align-items:center',
      'justify-content:center',
      'background:rgba(0,0,0,0.92)',
      'backdrop-filter:blur(1px)',
      'color:#ffffff',
      'font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif',
      'font-size:22px',
      'letter-spacing:0.02em',
      'pointer-events:auto',
      'user-select:none',
      'cursor:not-allowed',
    ].join(';');

    document.body.appendChild(overlay);
    ctx.state.pauseOverlayEl = overlay;
    return overlay;
  }

  function ensureNativePauseSuppressionStyles() {
    if (document.getElementById('syncdeck-native-pause-suppression')) return;

    const style = document.createElement('style');
    style.id = 'syncdeck-native-pause-suppression';
    style.textContent = [
      'body[data-syncdeck-hide-native-pause="true"] .pause-overlay,',
      'body[data-syncdeck-hide-native-pause="true"] .pause-help,',
      'body[data-syncdeck-hide-native-pause="true"] .resume-button,',
      'body[data-syncdeck-hide-native-pause="true"] .pause-screen,',
      'body[data-syncdeck-hide-native-pause="true"] [aria-label="Resume presentation"],',
      'body[data-syncdeck-hide-native-pause="true"] button[title="Resume presentation"] {',
      '  display: none !important;',
      '  visibility: hidden !important;',
      '  opacity: 0 !important;',
      '}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function syncNativePauseUiSuppression(ctx) {
    ensureNativePauseSuppressionStyles();
    const shouldHideNativePauseUi = ctx.state.role === 'student';
    document.body?.setAttribute('data-syncdeck-hide-native-pause', shouldHideNativePauseUi ? 'true' : 'false');
  }

  function createPauseInputBlocker(ctx) {
    return (event) => {
      if (!ctx.state.pauseLockedByHost) return;
      if (ctx.state.role !== 'student') return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    };
  }

  function stopGestureEvent(event) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }
  }

  function createTouchGestureBlocker(ctx) {
    const SWIPE_THRESHOLD_PX = 12;

    return {
      onTouchStart(event) {
        if (ctx.state.role !== 'student') return;
        if (ctx.state.pauseLockedByHost) return;
        if (event.touches.length !== 1) {
          ctx.state.touchGesture = null;
          return;
        }
        const touch = event.touches[0];
        ctx.state.touchGesture = {
          id: touch.identifier,
          startX: touch.clientX,
          startY: touch.clientY,
          handled: false,
        };
      },

      onTouchMove(event) {
        const gesture = ctx.state.touchGesture;
        if (!gesture || gesture.handled) return;
        if (ctx.state.role !== 'student' || ctx.state.pauseLockedByHost) return;

        const touch = Array.from(event.touches).find((entry) => entry.identifier === gesture.id);
        if (!touch) return;

        const deltaX = touch.clientX - gesture.startX;
        const deltaY = touch.clientY - gesture.startY;
        if (Math.abs(deltaX) < SWIPE_THRESHOLD_PX || Math.abs(deltaX) <= Math.abs(deltaY)) {
          return;
        }

        const nav = buildNavigationStatus(ctx);
        const isForwardSwipe = deltaX < 0;
        const canUseHorizontalRoute = isForwardSwipe ? nav.canGoRight : nav.canGoLeft;
        const canUseFragmentStep = isForwardSwipe
          ? (nav.canGoForward && hasForwardFragmentStep(ctx.deck))
          : (nav.canGoBack && hasBackwardFragmentStep(ctx.deck));

        if (canUseHorizontalRoute) {
          return;
        }

        stopGestureEvent(event);
        gesture.handled = true;

        if (!canUseFragmentStep) {
          return;
        }

        if (isForwardSwipe) {
          ctx.deck.next?.();
        } else {
          ctx.deck.prev?.();
        }
      },

      onTouchEnd() {
        ctx.state.touchGesture = null;
      },
    };
  }

  function applyPauseLockUi(ctx) {
    syncNativePauseUiSuppression(ctx);
    const shouldLock = ctx.state.role === 'student' && !!ctx.state.pauseLockedByHost;
    const overlay = ensurePauseOverlay(ctx);
    overlay.style.display = shouldLock ? 'flex' : 'none';
    overlay.setAttribute('aria-hidden', shouldLock ? 'false' : 'true');

    if (shouldLock) {
      // Ensure Reveal's own pause state also mirrors lock state.
      if (!ctx.deck.isPaused?.()) {
        ctx.deck.togglePause?.(true);
      }
      // Keep storyboard hidden while hard-paused.
      window.dispatchEvent(new CustomEvent('reveal-storyboard-set', { detail: { open: false } }));
    }
  }

  function wrapNavigationMethods(ctx) {
    const guardedMethods = [
      ['prev', (nav) => nav.canGoBack],
      ['next', (nav) => nav.canGoForward || nav.canGoDown],
      ['left', (nav) => nav.canGoLeft],
      ['right', (nav) => nav.canGoRight],
      ['up', (nav) => nav.canGoUp],
      ['down', (nav) => nav.canGoDown],
    ];

    guardedMethods.forEach(([methodName, predicate]) => {
      const original = ctx.deck?.[methodName];
      if (typeof original !== 'function') return;

      ctx.deck[methodName] = function wrappedNavigationMethod(...args) {
        if (!ctx.state.applyingRemote && (methodName === 'up' || methodName === 'down')) {
          return moveVertical(ctx, methodName);
        }

        if (!ctx.state.applyingRemote && (methodName === 'left' || methodName === 'right')) {
          return moveHorizontal(ctx, methodName);
        }

        if (!ctx.state.applyingRemote && ctx.state.role === 'student') {
          const nav = buildNavigationStatus(ctx);
          const canUseNext = methodName === 'next'
            ? (
              nav.canGoForward
              || nav.canGoDown
              || nav.canGoRight
              || canAdvanceRightWithinHF(ctx, nav)
            )
            : predicate(nav);
          if (!canUseNext) {
            return undefined;
          }
          if (
            methodName === 'prev'
            && isStudentReleasedFlatSlide(ctx, nav.current)
            && nav.canGoLeft
            && !canRewindLeftWithinHF(ctx, nav)
          ) {
            return moveHorizontal(ctx, 'left');
          }
          if (
            methodName === 'next'
            && nav.canGoRight
            && !nav.canGoDown
            && !canAdvanceRightWithinHF(ctx, nav)
          ) {
            return moveHorizontal(ctx, 'right');
          }
          if (
            methodName === 'next'
            && nav.canGoDown
            && nav.current.v === 0
          ) {
            const exactBoundary = exactTopSlideBoundary(ctx);
            if (
              exactBoundary
              && nav.current.h === exactBoundary.h
              && nav.current.f >= exactBoundary.f
            ) {
              if (typeof ctx.deck.down === 'function') {
                return ctx.deck.down();
              }
              return ctx.deck.slide?.(nav.current.h, nav.current.v + 1, -1);
            }
          }
        }
        return original.apply(this, args);
      };

      ctx.cleanup.push(() => {
        ctx.deck[methodName] = original;
      });
    });
  }

  function captureStudentBoundary(ctx, indices) {
    const current = normalizeIndices(indices ?? ctx.deck.getIndices());
    const boundary = normalizeBoundaryIndices(current);
    ctx.state.studentMaxIndices = boundary;
    // In follow-instructor mode with forward navigation disabled, the captured
    // instructor position acts as an exact safety-net max. UI controls already
    // suppress same-h down/fragment advance, but keeping the precise synced
    // indices here lets enforceStudentNavigationBoundary snap back if touch or
    // direct API calls move the student deeper within the current stack.
    ctx.state.exactStudentMaxIndices = (!ctx.config.studentCanNavigateForward && current.v === 0)
      ? current
      : null;
    ctx.state.lastAllowedStudentIndices = current;
    ctx.state.releaseStartH = boundary.h;
    ctx.state.releaseEndH = boundary.h;
  }

  function shouldEnforceExactBoundaryLock(ctx) {
    if (ctx.state.role !== 'student') return false;
    return ctx.state.hasExplicitBoundary || !ctx.config.studentCanNavigateForward;
  }

  function syncExactBoundaryFragmentLock(ctx) {
    if (ctx.state.role !== 'student') return false;
    if (!ctx.state.studentMaxIndices) return false;

    if (!shouldEnforceExactBoundaryLock(ctx)) {
      const hadExactBoundary = !!ctx.state.exactStudentMaxIndices;
      ctx.state.exactStudentMaxIndices = null;
      return hadExactBoundary;
    }

    const boundary = normalizeBoundaryIndices(ctx.state.studentMaxIndices);
    const current = normalizeIndices(ctx.deck.getIndices());
    if (current.h !== boundary.h || current.v !== 0) return false;

    const nextExactBoundary = current;
    const previousExactBoundary = ctx.state.exactStudentMaxIndices
      ? normalizeIndices(ctx.state.exactStudentMaxIndices)
      : null;

    if (previousExactBoundary && compareIndices(previousExactBoundary, nextExactBoundary) === 0) {
      return false;
    }

    ctx.state.exactStudentMaxIndices = nextExactBoundary;
    return true;
  }

  function syncExactBoundaryFromIndices(ctx, indices) {
    if (ctx.state.role !== 'student') return false;
    if (!ctx.state.studentMaxIndices) return false;

    if (!shouldEnforceExactBoundaryLock(ctx)) {
      const hadExactBoundary = !!ctx.state.exactStudentMaxIndices;
      ctx.state.exactStudentMaxIndices = null;
      return hadExactBoundary;
    }

    const boundary = normalizeBoundaryIndices(ctx.state.studentMaxIndices);
    const nextExactBoundary = normalizeIndices(indices);
    if (nextExactBoundary.h !== boundary.h || nextExactBoundary.v !== 0) return false;

    const previousExactBoundary = ctx.state.exactStudentMaxIndices
      ? normalizeIndices(ctx.state.exactStudentMaxIndices)
      : null;

    if (previousExactBoundary && compareIndices(previousExactBoundary, nextExactBoundary) === 0) {
      return false;
    }

    ctx.state.exactStudentMaxIndices = nextExactBoundary;
    return true;
  }

  function stateIndicesFromPayload(state) {
    return normalizeIndices({
      h: state?.indexh ?? state?.indices?.h ?? 0,
      v: state?.indexv ?? state?.indices?.v ?? 0,
      f: state?.indexf ?? state?.indices?.f ?? -1,
    });
  }

  function applySyncedState(ctx, payload, options = {}) {
    if (!payload?.state) return null;

    // Strip `overview` before applying — Reveal's built-in grid overview
    // should never be activated on the receiving end. Instead, route the
    // overview flag to the custom bottom-of-screen storyboard strip.
    const { overview, ...safeState } = payload.state;
    const resolvedState = resolveStudentSyncedState(ctx, safeState, options);
    ctx.deck.setState({
      ...safeState,
      indexh: resolvedState.applied.h,
      indexv: resolvedState.applied.v,
      indexf: resolvedState.applied.f,
    });
    if (overview !== undefined) {
      window.dispatchEvent(new CustomEvent('reveal-storyboard-set', { detail: { open: !!overview } }));
    }

    return resolvedState;
  }

  function applyRelativeInstructorSync(ctx, direction) {
    const baseIndices = normalizeIndices(ctx.state.lastSyncedInstructorIndices ?? ctx.deck.getIndices());
    const nextIndices = direction === 'prev'
      ? stepIndicesPrev(baseIndices)
      : stepIndicesNext(baseIndices);

    ctx.state.lastSyncedInstructorIndices = nextIndices;
    return applySyncedState(ctx, {
      state: {
        indexh: nextIndices.h,
        indexv: nextIndices.v,
        indexf: nextIndices.f,
      },
    });
  }

  function resolveStudentSyncedState(ctx, state, options = {}) {
    const incoming = stateIndicesFromPayload(state);

    if (ctx.state.role !== 'student') {
      return { applied: incoming, syncedBoundary: incoming };
    }

    const current = normalizeIndices(ctx.deck.getIndices());
    const preserveLocalStackPosition = !options.forceExact
      && current.h === incoming.h
      && topLevelSlideHasVerticalChildren(incoming.h)
      && (current.v > 0 || incoming.v > 0);
    const applied = preserveLocalStackPosition
      ? { h: incoming.h, v: current.v, f: current.f }
      : incoming;
    if (incoming.v === 0) {
      rememberTopSlideFragment(ctx, incoming);
    }
    if (applied.v === 0) {
      clearSuppressedFutureFragments();
    }

    const normalizedApplied = normalizeStudentVisibleIndices(ctx, applied);

    return {
      applied: normalizedApplied,
      syncedBoundary: incoming,
    };
  }

  /** Default boundary for a student before the instructor has progressed. */
  function titleSlideBoundary() {
    return { h: 0, v: 0, f: -1 };
  }

  function setStudentBoundary(ctx, indices, options = {}) {
    if (!indices) return false;

    const requestedBoundary = normalizeIndices(indices);
    const nextBoundary = normalizeBoundaryIndices(requestedBoundary);
    const current = normalizeIndices(ctx.deck.getIndices());
    ctx.state.studentMaxIndices = nextBoundary;
    ctx.state.hasExplicitBoundary = true;
    const releaseStartH = Number.isFinite(Number(options.releaseStartH))
      ? Number(options.releaseStartH)
      : normalizeIndices(ctx.deck.getIndices()).h;
    ctx.state.releaseStartH = Math.min(releaseStartH, nextBoundary.h);
    ctx.state.releaseEndH = Math.max(releaseStartH, nextBoundary.h);

    // Track whether this boundary originated locally (storyboard button) so the
    // storyboard can skip forward-restriction for the acting instructor.
    ctx.state.boundaryIsLocal = !!options.localBoundary;

    // Compare against the full requested position here rather than the
    // canonicalized horizontal boundary. This is the one place where a
    // same-h pullback should count as "past" so the student can be snapped
    // back to the instructor's exact current location (including the canonical
    // root position { h, v: 0, f: -1 } when the instructor is at the top of a
    // stack / fragment sequence). Normal boundary storage and steady-state
    // navigation enforcement remain horizontal-only via nextBoundary.
    const isPastBoundary = isPastRequestedBoundary(current, requestedBoundary);
    const shouldHoldTopSlideExactly = !options.localBoundary
      && ctx.state.role === 'student'
      && requestedBoundary.v === 0;
    const shouldExactLock = !options.localBoundary
      && ctx.state.role === 'student'
      && (isPastBoundary || shouldHoldTopSlideExactly);
    ctx.state.exactStudentMaxIndices = shouldExactLock && requestedBoundary.v === 0
      ? requestedBoundary
      : null;
    const snapTarget = shouldExactLock ? requestedBoundary : nextBoundary;
    let lastAllowedTarget = normalizeStudentVisibleIndices(ctx, current);

    // Notify the storyboard so it can display the boundary marker for all roles.
    window.dispatchEvent(new CustomEvent('reveal-storyboard-boundary-update', {
      detail: { indices: nextBoundary },
    }));

    if (ctx.state.role === 'student') {
      // A boundary grant changes the released region but should not pull a
      // student forward on its own. Only snap when the student is already past
      // the new boundary; later synced instructor movement can still pull them.
      if (isPastBoundary) {
        const normalizedSnapTarget = normalizeStudentVisibleIndices(ctx, snapTarget);
        ctx.deck.slide(normalizedSnapTarget.h, normalizedSnapTarget.v, normalizedSnapTarget.f);
        lastAllowedTarget = normalizedSnapTarget;
      }
    }

    // Reset the allowed-position cache for each explicit boundary session so a
    // later snap-back cannot reuse a stale v/f location from an older boundary
    // on the same horizontal slide.
    ctx.state.lastAllowedStudentIndices = normalizeStudentVisibleIndices(ctx, lastAllowedTarget);

    // Update navigation controls to reflect new boundary.
    updateNavigationControls(ctx);

    safePostToParent(ctx, 'studentBoundaryChanged', {
      reason: options.reason || 'setStudentBoundary',
      studentBoundary: getStudentBoundary(ctx),
    });
    emitLocalStatusEvent(ctx, options.reason || 'setStudentBoundary');

    return true;
  }

  function clearStudentBoundary(ctx, reason) {
    ctx.state.studentMaxIndices = null;
    ctx.state.hasExplicitBoundary = false;
    ctx.state.boundaryIsLocal = false;
    ctx.state.exactStudentMaxIndices = null;
    ctx.state.lastAllowedStudentIndices = null;
    ctx.state.releaseStartH = null;
    ctx.state.releaseEndH = null;
    window.dispatchEvent(new CustomEvent('reveal-storyboard-boundary-update', {
      detail: { indices: null },
    }));

    // Update navigation controls to reflect cleared boundary.
    updateNavigationControls(ctx);

    safePostToParent(ctx, 'studentBoundaryChanged', {
      reason: reason || 'clearBoundary',
      studentBoundary: null,
    });
    emitLocalStatusEvent(ctx, reason || 'clearBoundary');
  }

  function resetStudentFollowInstructorState(ctx) {
    ctx.state.studentMaxIndices = null;
    ctx.state.hasExplicitBoundary = false;
    ctx.state.boundaryIsLocal = false;
    ctx.state.exactStudentMaxIndices = null;
    ctx.state.lastAllowedStudentIndices = null;
    ctx.state.releaseStartH = null;
    ctx.state.releaseEndH = null;
    window.dispatchEvent(new CustomEvent('reveal-storyboard-boundary-update', {
      detail: { indices: null },
    }));
  }

  function enforceStudentNavigationBoundary(ctx) {
    // This now acts as a safety net. The preventive control system (updateNavigationControls)
    // should block navigation before it happens, but we keep this as a fallback for any
    // edge cases where navigation might slip through (e.g., direct API calls, browser bugs).
    if (ctx.state.applyingRemote) return;
    if (ctx.state.role !== 'student') return;
    if (!ctx.state.studentMaxIndices) return;

    const current = normalizeStudentVisibleIndices(ctx, ctx.deck.getIndices());
    const max = normalizeBoundaryIndices(ctx.state.studentMaxIndices);
    const lastAllowed = ctx.state.lastAllowedStudentIndices
      ? normalizeIndices(ctx.state.lastAllowedStudentIndices)
      : null;
    const exactMax = exactTopSlideBoundary(ctx);

    const canGoBack = !!ctx.config.studentCanNavigateBack;
    // An explicit boundary (allowStudentForwardTo / setStudentBoundary) always
    // enforces the forward limit regardless of the studentCanNavigateForward
    // config flag.  Config flags only govern "follow instructor" mode.
    const canGoForward = ctx.state.hasExplicitBoundary
      ? false
      : !!ctx.config.studentCanNavigateForward;

    let shouldReset = false;
    if (!canGoForward && current.h > max.h) shouldReset = true;
    if (!canGoBack && current.h < max.h) shouldReset = true;
    if (!canGoBack && lastAllowed && compareIndices(current, lastAllowed) < 0) shouldReset = true;
    if (!canGoForward && isPastForwardBoundary(ctx, current)) shouldReset = true;

    if (!shouldReset) {
      if (compareIndices(current, normalizeIndices(ctx.deck.getIndices())) !== 0) {
        ctx.state.applyingRemote = true;
        try {
          ctx.deck.slide(current.h, current.v, current.f);
        } finally {
          queueMicrotask(() => {
            ctx.state.applyingRemote = false;
          });
        }
      }
      ctx.state.lastAllowedStudentIndices = current;
      return;
    }

    const target = (lastAllowed && lastAllowed.h === max.h)
      ? lastAllowed
      : (exactMax || max);

    ctx.state.applyingRemote = true;
    try {
      ctx.deck.slide(target.h, target.v, target.f);
    } finally {
      queueMicrotask(() => {
        ctx.state.applyingRemote = false;
      });
    }
  }

  function chalkboardApi() {
    return window.RevealChalkboard || null;
  }

  function callChalkboard(ctx, method, args = []) {
    const api = chalkboardApi();
    if (!api) {
      safePostToParent(ctx, 'warn', { message: 'RevealChalkboard not loaded' });
      return false;
    }
    if (typeof api[method] !== 'function') {
      safePostToParent(ctx, 'warn', { message: `RevealChalkboard.${method} not available` });
      return false;
    }
    try {
      api[method](...(Array.isArray(args) ? args : []));
      return true;
    } catch (error) {
      safePostToParent(ctx, 'warn', { message: `RevealChalkboard.${method} failed`, error: String(error) });
      return false;
    }
  }

  function applyCommand(ctx, command) {
    const deck = ctx.deck;
    const payload = command.payload || {};
    let shouldCaptureStudentBoundary = false;
    let boundaryCaptureReason = 'captureStudentBoundary';
    let boundaryCaptureTarget = null;

    if (!deck) return;

    ctx.state.applyingRemote = true;
    try {
      switch (command.name) {
        case 'next':
          if (ctx.state.role === 'student' && !ctx.state.hasExplicitBoundary && ctx.state.lastSyncedInstructorIndices) {
            payload.__resolvedSyncBoundary = applyRelativeInstructorSync(ctx, 'next')?.syncedBoundary || null;
            boundaryCaptureTarget = payload.__resolvedSyncBoundary;
          } else {
            deck.next();
            boundaryCaptureTarget = normalizeIndices(ctx.deck.getIndices());
            ctx.state.lastSyncedInstructorIndices = boundaryCaptureTarget;
          }
          shouldCaptureStudentBoundary = true;
          break;
        case 'prev':
          if (ctx.state.role === 'student' && !ctx.state.hasExplicitBoundary && ctx.state.lastSyncedInstructorIndices) {
            payload.__resolvedSyncBoundary = applyRelativeInstructorSync(ctx, 'prev')?.syncedBoundary || null;
            boundaryCaptureTarget = payload.__resolvedSyncBoundary;
          } else {
            deck.prev();
            boundaryCaptureTarget = normalizeIndices(ctx.deck.getIndices());
            ctx.state.lastSyncedInstructorIndices = boundaryCaptureTarget;
          }
          shouldCaptureStudentBoundary = true;
          break;
        case 'slide':
          if (ctx.state.role === 'student') {
            payload.__resolvedSyncBoundary = applySyncedState(ctx, {
              state: {
                indexh: payload.h ?? 0,
                indexv: payload.v ?? 0,
                indexf: payload.f,
              },
            })?.syncedBoundary || null;
            boundaryCaptureTarget = payload.__resolvedSyncBoundary;
          } else {
            deck.slide(payload.h ?? 0, payload.v ?? 0, payload.f);
            boundaryCaptureTarget = normalizeIndices({ h: payload.h ?? 0, v: payload.v ?? 0, f: payload.f });
          }
          shouldCaptureStudentBoundary = true;
          ctx.state.lastSyncedInstructorIndices = boundaryCaptureTarget;
          break;
        case 'setState':
          payload.__resolvedSyncBoundary = applySyncedState(ctx, payload)?.syncedBoundary || null;
          shouldCaptureStudentBoundary = true;
          boundaryCaptureTarget = payload.__resolvedSyncBoundary;
          ctx.state.lastSyncedInstructorIndices = boundaryCaptureTarget;
          break;
        case 'syncInstructorPosition':
          // Records the instructor's position for a student without moving the
          // deck: the follow-mode boundary, exact fragment lock and remembered top
          // slide fragment follow the instructor while the student stays where
          // they navigated. Hosts send it in place of setState to a student who
          // has stepped back from the instructor.
          if (ctx.state.role === 'student') {
            const instructorIndices = stateIndicesFromPayload(payload.state || payload);
            rememberTopSlideFragment(ctx, instructorIndices);
            payload.__resolvedSyncBoundary = instructorIndices;
            shouldCaptureStudentBoundary = true;
            boundaryCaptureReason = 'syncInstructorPosition';
            boundaryCaptureTarget = instructorIndices;
            ctx.state.lastSyncedInstructorIndices = instructorIndices;
          }
          break;
        case 'syncToInstructor':
          if (ctx.state.role === 'student') {
            resetStudentFollowInstructorState(ctx);
          }
          payload.__resolvedSyncBoundary = applySyncedState(ctx, payload, { forceExact: true })?.syncedBoundary || null;
          shouldCaptureStudentBoundary = true;
          boundaryCaptureReason = 'syncToInstructor';
          boundaryCaptureTarget = payload.__resolvedSyncBoundary;
          ctx.state.lastSyncedInstructorIndices = boundaryCaptureTarget;
          break;

        // overview commands → custom storyboard strip (not Reveal's built-in grid).
        // The container site can send these directly from a button or toolbar.
        case 'toggleOverview':
          window.dispatchEvent(new CustomEvent('reveal-storyboard-toggle'));
          break;

        case 'showOverview':
          window.dispatchEvent(new CustomEvent('reveal-storyboard-set', { detail: { open: true } }));
          break;

        case 'hideOverview':
          window.dispatchEvent(new CustomEvent('reveal-storyboard-set', { detail: { open: false } }));
          break;
        case 'togglePause':
          if (ctx.state.role === 'student') {
            const requestedPause = (payload.override === undefined)
              ? !deck.isPaused?.()
              : !!payload.override;
            ctx.state.pauseLockedByHost = requestedPause;
            applyPauseLockUi(ctx);
          }
          deck.togglePause?.(payload.override);
          break;
        case 'pause':
          if (ctx.state.role === 'student') {
            ctx.state.pauseLockedByHost = true;
            applyPauseLockUi(ctx);
          }
          if (!deck.isPaused?.()) deck.togglePause?.(true);
          break;
        case 'resume':
          if (ctx.state.role === 'student') {
            ctx.state.pauseLockedByHost = false;
            applyPauseLockUi(ctx);
          }
          if (deck.isPaused?.()) deck.togglePause?.(false);
          break;
        case 'setRole':
          applyRoleChange(ctx, payload.role, 'roleChanged');
          break;
        case 'allowStudentForwardTo': {
          const target = payload.indices || payload;
          setStudentBoundary(ctx, target, {
            reason: 'allowStudentForwardTo',
            releaseStartH: payload.releaseStartH,
          });
          break;
        }
        case 'setStudentBoundary': {
          const target = payload.indices || payload;
          setStudentBoundary(ctx, target, {
            reason: 'setStudentBoundary',
            releaseStartH: payload.releaseStartH,
          });
          break;
        }
        case 'clearBoundary':
          clearStudentBoundary(ctx, 'clearBoundary');
          break;
        case 'chalkboardCall':
          if (payload.method) {
            callChalkboard(ctx, payload.method, payload.args || []);
          }
          break;
        case 'toggleChalkboard':
          callChalkboard(ctx, 'toggleChalkboard');
          break;
        case 'toggleNotesCanvas':
          callChalkboard(ctx, 'toggleNotesCanvas');
          break;
        case 'clearChalkboard':
          callChalkboard(ctx, 'clear');
          break;
        case 'resetChalkboard':
          callChalkboard(ctx, 'reset');
          break;
        case 'chalkboardStroke': {
          // Relay a single draw/erase event from the instructor onto student canvas.
          const { mode: strokeMode, slide: strokeSlide, event: strokeEvent } = payload;
          if (strokeMode != null && strokeSlide && strokeEvent) {
            callChalkboard(ctx, 'replayStroke', [strokeMode, strokeSlide, strokeEvent]);
          }
          break;
        }
        case 'chalkboardState':
          // Full state sync — replace storage and redraw current slide.
          if (payload.storage) {
            callChalkboard(ctx, 'loadState', [payload.storage]);
          }
          break;
        case 'requestChalkboardState': {
          // Host asks the active authoring iframe for a full state snapshot.
          const cbApi = chalkboardApi();
          if (cbApi) {
            safePostToParent(ctx, 'chalkboardState', { storage: cbApi.getData() });
          }
          break;
        }
        case 'ping':
          safePostToParent(ctx, 'pong', { ok: true });
          break;
        default:
          safePostToParent(ctx, 'warn', { message: `Unknown command: ${command.name}` });
      }

      // Auto-advance boundary when instructor syncs a position — but only if no
      // explicit boundary (allowStudentForwardTo / setStudentBoundary) is in
      // effect.  An explicit grant should not be silently overwritten by a sync.
      if (shouldCaptureStudentBoundary && ctx.state.role === 'student' && !ctx.state.hasExplicitBoundary) {
        captureStudentBoundary(ctx, boundaryCaptureTarget || ctx.deck.getIndices());
        updateNavigationControls(ctx);
        emitLocalStatusEvent(ctx, boundaryCaptureReason);
      }

      const syncedBoundaryIndices = (
        command.name === 'setState'
        || command.name === 'syncToInstructor'
        || command.name === 'slide'
        || command.name === 'syncInstructorPosition'
      )
        ? payload.__resolvedSyncBoundary
        : null;
      // Only a command that moved the deck to the instructor's position may take
      // the exact lock from the deck's current position. Other commands (boundary,
      // chalkboard, pause, overview) leave it alone: a student who stepped back on
      // the boundary slide would otherwise be locked at their own fragment.
      const movedDeckToInstructor = command.name === 'next' || command.name === 'prev';
      let exactBoundaryChanged = false;
      if (syncedBoundaryIndices) {
        exactBoundaryChanged = syncExactBoundaryFromIndices(ctx, syncedBoundaryIndices);
      } else if (movedDeckToInstructor) {
        exactBoundaryChanged = syncExactBoundaryFragmentLock(ctx);
      }

      if (ctx.state.role === 'student' && ctx.state.studentMaxIndices && exactBoundaryChanged) {
        updateNavigationControls(ctx);
        emitLocalStatusEvent(ctx, 'syncExactBoundaryFragmentLock');
      }

      // If a synced state explicitly carries paused=true/false, mirror lock state
      // for students so local unpause cannot override a host pause.
      if (command.name === 'setState' && ctx.state.role === 'student') {
        const statePaused = payload?.state?.paused;
        if (typeof statePaused === 'boolean') {
          ctx.state.pauseLockedByHost = statePaused;
          applyPauseLockUi(ctx);
          if (!!ctx.deck.isPaused?.() !== statePaused) {
            ctx.deck.togglePause?.(statePaused);
          }
        }
      }
    } finally {
      queueMicrotask(() => {
        ctx.state.applyingRemote = false;
      });
    }
  }

  function wireDeckEvents(ctx) {
    const deck = ctx.deck;
    const controls = document.querySelector('.reveal .controls');

    const enforceStudentBounds = () => {
      enforceStudentNavigationBoundary(ctx);
      // Update controls after each navigation event to reflect current capabilities
      // (e.g., when reaching the last slide, forward navigation should be disabled).
      updateNavigationControls(ctx);
    };

    deck.on('slidechanged', enforceStudentBounds);
    deck.on('fragmentshown', enforceStudentBounds);
    deck.on('fragmenthidden', enforceStudentBounds);

    const emitState = () => {
      if (ctx.state.applyingRemote) return;
      safePostToParent(ctx, 'state', buildSyncStatusPayload(ctx, 'stateChanged'));
    };

    const emitActivityRequest = () => {
      emitActivityRequestForCurrentSlide(ctx);
    };

    const emitActivityPreload = () => {
      const preloadPayload = buildFutureActivityPreloadPayload(ctx);
      emitActivityPreloadRequest(ctx, preloadPayload);
      emitActivityBundlePreloadRequest(ctx, preloadPayload);
    };

    const enforcePauseLock = () => {
      if (ctx.state.applyingRemote) return;
      if (ctx.state.role !== 'student') return;
      if (!ctx.state.pauseLockedByHost) return;

      // Student tried to unpause locally while host lock is active.
      ctx.state.applyingRemote = true;
      try {
        if (!deck.isPaused?.()) {
          deck.togglePause?.(true);
        }
        applyPauseLockUi(ctx);
      } finally {
        queueMicrotask(() => {
          ctx.state.applyingRemote = false;
        });
      }
    };

    // When an authoring role changes slides, send a full chalkboard snapshot so
    // the host can replace its delta buffer with a clean checkpoint.
    // Using slidechanged only (not fragmentshown/hidden) — fragment moves
    // don't change the active drawing layer, so there is nothing to flush.
    const flushChalkboardState = () => {
      if (ctx.state.applyingRemote) return;
      if (!canBroadcastChalkboard(ctx)) return;
      const cbApi = chalkboardApi();
      if (cbApi) {
        safePostToParent(ctx, 'chalkboardState', { storage: cbApi.getData() });
      }
    };

    deck.on('slidechanged', emitState);
    deck.on('slidechanged', emitActivityRequest);
    deck.on('slidechanged', emitActivityPreload);
    deck.on('slidechanged', flushChalkboardState);
    deck.on('fragmentshown', emitState);
    deck.on('fragmenthidden', emitState);

    if (controls) {
      ['.navigate-left', '.navigate-right', '.navigate-up', '.navigate-down'].forEach((selector) => {
        const button = controls.querySelector(selector);
        if (!button) return;
        const replacement = button.cloneNode(true);
        button.replaceWith(replacement);
      });

      const currentControls = document.querySelector('.reveal .controls');
      if (currentControls) {
        const supportsPointerEvents = typeof window.PointerEvent === 'function';

        const handleDirectionalControl = (button) => {
          debugLog(() => ['control:activate', {
            role: ctx.state.role,
            button: button.className,
            current: normalizeIndices(ctx.deck.getIndices()),
            activeElement: describeElement(document.activeElement),
          }]);
          if (button.matches('.navigate-left')) {
            ctx.deck.left?.();
          } else if (button.matches('.navigate-right')) {
            ctx.deck.right?.();
          } else if (button.matches('.navigate-up')) {
            ctx.deck.up?.();
          } else if (button.matches('.navigate-down')) {
            ctx.deck.down?.();
          }
        };

        const interceptControlPress = (event) => {
          const button = event.target?.closest?.('.navigate-left, .navigate-right, .navigate-up, .navigate-down');
          if (!button) return null;

          event.preventDefault();
          event.stopPropagation();
          if (typeof event.stopImmediatePropagation === 'function') {
            event.stopImmediatePropagation();
          }
          return button;
        };

        const interceptControlActivate = (event) => {
          const button = interceptControlPress(event);
          if (!button) return;
          handleDirectionalControl(button);
        };

        const interceptControlClick = (event) => {
          const button = interceptControlPress(event);
          if (!button) return;
          // Pointer-originated activations were already handled on pointerdown.
          // Keep click handling for keyboard/programmatic activation.
          if (supportsPointerEvents && event.detail !== 0) {
            return;
          }
          handleDirectionalControl(button);
        };

        if (supportsPointerEvents) {
          currentControls.addEventListener('pointerdown', interceptControlActivate, true);
        } else {
          currentControls.addEventListener('mousedown', interceptControlActivate, true);
          currentControls.addEventListener('touchstart', interceptControlActivate, true);
        }
        currentControls.addEventListener('click', interceptControlClick, true);
        ctx.cleanup.push(() => {
          if (supportsPointerEvents) {
            currentControls.removeEventListener('pointerdown', interceptControlActivate, true);
          } else {
            currentControls.removeEventListener('mousedown', interceptControlActivate, true);
            currentControls.removeEventListener('touchstart', interceptControlActivate, true);
          }
          currentControls.removeEventListener('click', interceptControlClick, true);
        });
      }
    }

    const interceptDirectionalKeyboard = (event) => {
      debugLog(() => ['raw-keydown', {
        key: event.key,
        defaultPrevented: event.defaultPrevented,
        target: describeElement(event.target),
        activeElement: describeElement(document.activeElement),
      }]);
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const isVerticalKey = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const isHorizontalKey = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const lowerKey = typeof event.key === 'string' ? event.key.toLowerCase() : '';
      const isInstructorPauseKey = (ctx.state.role === 'instructor' || ctx.state.role === 'standalone')
        && (lowerKey === 'b' || lowerKey === 'p');
      const isStudentPrevKey = ctx.state.role === 'student'
        && (event.key === 'PageUp' || lowerKey === 'h');
      const isStudentNextKey = ctx.state.role === 'student'
        && (event.key === 'PageDown' || event.key === ' ' || event.code === 'Space' || lowerKey === 'l');
      if (!isVerticalKey && !isHorizontalKey && !isStudentPrevKey && !isStudentNextKey && !isInstructorPauseKey) return;

      if (ctx.state.role === 'student' && ctx.state.pauseLockedByHost) {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
        return;
      }

      const target = event.target;
      if (
        target instanceof HTMLElement
        && (target.isContentEditable
          || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }

      debugLog(() => ['keyboard:intercept', {
        role: ctx.state.role,
        key: event.key,
        current: normalizeIndices(ctx.deck.getIndices()),
        activeElement: describeElement(document.activeElement),
      }]);

      if (isInstructorPauseKey) {
        ctx.deck.togglePause?.();
      } else if (event.key === 'ArrowUp') {
        ctx.deck.up?.();
      } else if (event.key === 'ArrowDown') {
        ctx.deck.down?.();
      } else if (event.key === 'ArrowLeft') {
        ctx.deck.left?.();
      } else if (event.key === 'ArrowRight') {
        ctx.deck.right?.();
      } else if (isStudentPrevKey) {
        if (lowerKey === 'h') {
          ctx.deck.left?.();
        } else {
          ctx.deck.prev?.();
        }
      } else if (isStudentNextKey) {
        if (lowerKey === 'l') {
          ctx.deck.right?.();
        } else {
          ctx.deck.next?.();
        }
      }
    };

    window.addEventListener('keydown', interceptDirectionalKeyboard, true);
    ctx.cleanup.push(() => {
      window.removeEventListener('keydown', interceptDirectionalKeyboard, true);
    });
    deck.on('paused', emitState);
    deck.on('resumed', emitState);
    deck.on('resumed', enforcePauseLock);
    deck.on('overviewshown', emitState);
    deck.on('overviewhidden', emitState);

    // Emit state to the host whenever the storyboard strip opens or closes so
    // the host can reflect the storyboard state in its own UI (overview field).
    // Bypasses applyingRemote so the host receives confirmation even when the
    // toggle was triggered by a remote command.
    const onStoryboardChanged = () => {
      safePostToParent(ctx, 'state', buildSyncStatusPayload(ctx, 'storyboardChanged'));
    };
    window.addEventListener('reveal-storyboard-changed', onStoryboardChanged);

    // When the instructor clicks a boundary button in the storyboard, relay the
    // new boundary to the host so it can propagate to the student iframe.
    // localBoundary:true lets the storyboard skip forward-restriction so the
    // acting instructor's own view is never blanked.
    const onBoundaryMoved = (event) => {
      if (ctx.state.role !== 'instructor') return;
      const indices = event.detail?.indices;
      if (!indices) {
        clearStudentBoundary(ctx, 'instructorCleared');
        return;
      }
      setStudentBoundary(ctx, indices, {
        reason: 'instructorSet',
        localBoundary: true,
        releaseStartH: normalizeIndices(ctx.deck.getIndices()).h,
      });
    };
    window.addEventListener('reveal-storyboard-boundary-moved', onBoundaryMoved);

    // Relay chalkboard draw/erase events to the host so it can forward them
    // to downstream viewers. Only relayed when this frame can author state.
    // The plugin fires 'broadcast' CustomEvents on document; event.content
    // carries {sender, type:'draw'|'erase', mode, board, fromX/Y, toX/Y, color,
    // x, y, timestamp} — all coordinates are already in logical space
    // (divided by canvas scale) so students can replay them at any viewport size.
    const onChalkboardBroadcast = (event) => {
      if (!canBroadcastChalkboard(ctx)) return;
      const c = event.content;
      if (!c || c.sender !== 'chalkboard-plugin') return;
      // Normalize f:-1 so strokes are stored under the same key that
      // getSlideData uses — fragments share one drawing layer per slide.
      const { h, v } = deck.getIndices();
      const slide = { h, v, f: -1 };
      if (c.type === 'draw') {
        safePostToParent(ctx, 'chalkboardStroke', {
          mode: c.mode,
          slide,
          event: { type: 'draw', x1: c.fromX, y1: c.fromY, x2: c.toX, y2: c.toY, color: c.color, board: c.board, time: c.timestamp },
        });
      } else if (c.type === 'erase') {
        safePostToParent(ctx, 'chalkboardStroke', {
          mode: c.mode,
          slide,
          event: { type: 'erase', x: c.x, y: c.y, board: c.board, time: c.timestamp },
        });
      }
    };
    document.addEventListener('broadcast', onChalkboardBroadcast);

    const pauseBlocker = createPauseInputBlocker(ctx);
    const touchGestureBlocker = createTouchGestureBlocker(ctx);
    const blockedEvents = ['keydown', 'keyup', 'keypress', 'wheel', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'pointerdown', 'pointerup'];
    blockedEvents.forEach((eventName) => {
      window.addEventListener(eventName, pauseBlocker, true);
    });
    window.addEventListener('touchstart', touchGestureBlocker.onTouchStart, { capture: true, passive: true });
    window.addEventListener('touchmove', touchGestureBlocker.onTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', touchGestureBlocker.onTouchEnd, true);
    window.addEventListener('touchcancel', touchGestureBlocker.onTouchEnd, true);

    ctx.cleanup.push(() => {
      deck.off('slidechanged', enforceStudentBounds);
      deck.off('fragmentshown', enforceStudentBounds);
      deck.off('fragmenthidden', enforceStudentBounds);
      deck.off('slidechanged', emitState);
      deck.off('slidechanged', emitActivityRequest);
      deck.off('slidechanged', emitActivityPreload);
      deck.off('slidechanged', flushChalkboardState);
      deck.off('fragmentshown', emitState);
      deck.off('fragmenthidden', emitState);
      deck.off('paused', emitState);
      deck.off('resumed', emitState);
      deck.off('resumed', enforcePauseLock);
      deck.off('overviewshown', emitState);
      deck.off('overviewhidden', emitState);
      window.removeEventListener('reveal-storyboard-changed', onStoryboardChanged);
      window.removeEventListener('reveal-storyboard-boundary-moved', onBoundaryMoved);
      document.removeEventListener('broadcast', onChalkboardBroadcast);
      blockedEvents.forEach((eventName) => {
        window.removeEventListener(eventName, pauseBlocker, true);
      });
      window.removeEventListener('touchstart', touchGestureBlocker.onTouchStart, true);
      window.removeEventListener('touchmove', touchGestureBlocker.onTouchMove, true);
      window.removeEventListener('touchend', touchGestureBlocker.onTouchEnd, true);
      window.removeEventListener('touchcancel', touchGestureBlocker.onTouchEnd, true);
    });
  }

  function wireWindowMessageListener(ctx) {
    const onMessage = (event) => {
      if (!isAllowedOrigin(event.origin, ctx.config.allowedOrigins)) return;
      const data = event.data;
      if (!data || data.type !== ctx.config.messageType) return;

      if (ctx.config.deckId && data.deckId && data.deckId !== ctx.config.deckId) return;

      if (data.action === 'command' && data.payload) {
        applyCommand(ctx, data.payload);
      }

      if (data.action === 'requestState') {
        safePostToParent(ctx, 'state', buildSyncStatusPayload(ctx, 'requestState'));
      }
    };

    window.addEventListener('message', onMessage);
    ctx.cleanup.push(() => window.removeEventListener('message', onMessage));
  }

  function initPlugin(deck) {
    const config = {
      ...DEFAULTS,
      ...(deck.getConfig().iframeSync || {}),
    };

    const ctx = {
      deck,
      config,
      cleanup: [],
      state: {
        // Always start as 'standalone' until the host explicitly promotes the
        // role via setRole. This prevents boundary controls from appearing in
        // any unmanaged context (direct browser, VS Code preview, etc.).
        role: 'standalone',
        applyingRemote: false,
        pauseLockedByHost: false,
        pauseOverlayEl: null,
        studentMaxIndices: titleSlideBoundary(),  // default: title slide until instructor progresses
        hasExplicitBoundary: false,  // true once allowStudentForwardTo/setStudentBoundary received
        boundaryIsLocal: false,      // true when boundary was set by storyboard button (acting instructor)
        exactStudentMaxIndices: null,
        lastAllowedStudentIndices: titleSlideBoundary(),
        lastSyncedInstructorIndices: null,
        topSlideFragmentsByH: {},
        touchGesture: null,
        releaseStartH: null,
        releaseEndH: null,
        standaloneControlRefreshTimer: null,
        lastPublishedMetadata: null,
        fragmentBoundaryCueEl: null,
        lastFragmentBoundarySignature: null,
      },
    };

    debugLog(() => ['init', {
      role: ctx.state.role,
      deckId: config.deckId || null,
      hostOrigin: config.hostOrigin,
    }]);

    wireDeckEvents(ctx);
    wireWindowMessageListener(ctx);
    wireMetadataObserver(ctx);
    wrapNavigationMethods(ctx);
    applyPauseLockUi(ctx);

    // Initialize navigation controls based on starting role and capabilities.
    updateNavigationControls(ctx);
    scheduleStandaloneControlRefresh(ctx, 1000);

    const api = {
      version: IFRAME_SYNC_VERSION,
      getRole: () => ctx.state.role,
      getStudentBoundary: () => getStudentBoundary(ctx),
      getCapabilities: () => getRoleCapabilities(ctx),
      getStatus: () => buildSyncStatusPayload(ctx, 'apiGetStatus'),
      getFragmentBoundary: () => buildFragmentBoundaryPayload(ctx),
      getMetadata: () => getPresentationMetadata(),
      setRole: (role) => {
        applyRoleChange(ctx, role, 'apiSetRole');
      },
      sendState: () => safePostToParent(ctx, 'state', currentDeckState(deck)),
      sendMetadata: (options) => emitMetadata(ctx, options),
      sendCustom: (eventName, payload) => safePostToParent(ctx, eventName, payload || {}),
      chalkboard: {
        call: (method, ...args) => callChalkboard(ctx, method, args),
        toggleBoard: () => callChalkboard(ctx, 'toggleChalkboard'),
        toggleNotes: () => callChalkboard(ctx, 'toggleNotesCanvas'),
        clear: () => callChalkboard(ctx, 'clear'),
        reset: () => callChalkboard(ctx, 'reset'),
      },
      destroy: () => {
        if (ctx.state.standaloneControlRefreshTimer) {
          clearTimeout(ctx.state.standaloneControlRefreshTimer);
          ctx.state.standaloneControlRefreshTimer = null;
        }
        if (ctx.state.pauseOverlayEl) {
          ctx.state.pauseOverlayEl.remove();
          ctx.state.pauseOverlayEl = null;
        }
        if (ctx.state.fragmentBoundaryCueEl) {
          ctx.state.fragmentBoundaryCueEl.remove();
          ctx.state.fragmentBoundaryCueEl = null;
        }
        ctx.cleanup.forEach((fn) => fn());
        ctx.cleanup = [];
      },
    };

    // Assign to window before announceReady so the storyboard can read the
    // API immediately when it receives the reveal-iframesync-status event.
    window.RevealIframeSyncAPI = api;

    if (config.autoAnnounceReady) {
      announceReady(ctx, 'init');
      emitActivityRequestForCurrentSlide(ctx);
      const preloadPayload = buildFutureActivityPreloadPayload(ctx);
      emitActivityPreloadRequest(ctx, preloadPayload);
      emitActivityBundlePreloadRequest(ctx, preloadPayload);
    }

    return api;
  }

  window.RevealIframeSync = window.RevealIframeSync || {
    id: 'RevealIframeSync',
    version: IFRAME_SYNC_VERSION,
    init: initPlugin,
  };
})();
