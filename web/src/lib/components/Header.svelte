<script lang="ts">
  import { theme } from '../stores/theme.svelte'

  interface Props {
    live?: boolean
    focus?: boolean
    idle?: boolean
    onToggleFocus?: () => void
  }

  let { live = false, focus = false, idle = false, onToggleFocus }: Props = $props()

  const isDark = $derived(theme.resolved === 'dark')

  let scrolled = $state(false)
  const onScroll = () => (scrolled = window.scrollY > 8)
</script>

<svelte:window onscroll={onScroll} />

<header
  class={['site-header', idle && 'site-header--idle', scrolled && 'site-header--scrolled']}
  inert={idle}
>
  <div class="header-inner">
    <div class="brand-group">
      <a
        href="https://ikziriv.com/"
        target="_blank"
        rel="noopener noreferrer"
        class="brand-mark"
        aria-label="Ikziriv — Creator site"
      >
        <img
          class="brand-logo"
          src={isDark ? '/ikziriv-logo-white.webp' : '/ikziriv-logo-color.webp'}
          alt=""
          width="40"
          height="34"
          aria-hidden="true"
        />
        <span class="brand-text">
          <span class="brand-name">IKZIRIV</span>
          <span class="brand-tagline">Design &amp; Development</span>
        </span>
      </a>
      <span class="crumb-sep" aria-hidden="true"></span>
      <nav class="crumb" aria-label="Breadcrumb">
        <a
          href="https://ikziriv.com/labs"
          target="_blank"
          rel="noopener noreferrer"
          class="crumb-parent"
        >
          Labs
        </a>
        <span class="crumb-slash" aria-hidden="true">/</span>
        <span class="crumb-current">Facees</span>
      </nav>
    </div>

    <div class="header-actions">
      <span class={['status-pill', live && 'status-pill--live']}>
        <span class="status-dot" aria-hidden="true"></span>
        <span>{live ? 'LIVE' : 'LAB · 01'}</span>
      </span>

      <a
        href="https://github.com/Ikziriv/facees"
        target="_blank"
        rel="noopener noreferrer"
        class="icon-btn"
        aria-label="Facees on GitHub"
        title="github.com/Ikziriv/facees"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
          ></path>
        </svg>
      </a>

      {#if onToggleFocus}
        <button
          type="button"
          class="icon-btn"
          onclick={onToggleFocus}
          aria-pressed={focus}
          aria-label={focus ? 'Exit focus mode' : 'Enter focus mode'}
          title={focus ? 'Show all sections' : 'Focus mode — studio only'}
        >
          {#if focus}
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"></path>
            </svg>
          {:else}
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"></path>
            </svg>
          {/if}
        </button>
      {/if}

      <button
        type="button"
        class="icon-btn"
        onclick={() => theme.toggle()}
        aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        title={isDark ? 'Light mode' : 'Dark mode'}
      >
        {#if isDark}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4"></circle>
            <path
              d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
            ></path>
          </svg>
        {:else}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
          </svg>
        {/if}
      </button>
    </div>
  </div>
</header>

<style>
  .site-header {
    position: fixed;
    inset-inline: 0;
    top: 0;
    z-index: 40;
    /* iPhone notch in portrait: keep brand/actions below the status bar */
    padding-top: env(safe-area-inset-top);
    background: color-mix(in srgb, var(--bg-primary) 76%, transparent);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border-bottom: 1px solid var(--border-secondary);
    transition:
      background-color 300ms ease,
      border-color 300ms ease,
      opacity 300ms ease,
      transform 400ms var(--ease-smooth);
  }

  /* Focus-mode idle: chrome slides away until the next pointer/key input */
  .site-header--idle {
    opacity: 0;
    transform: translateY(-100%);
    pointer-events: none;
  }

  /* Scrolled: stronger separation once content passes under the glass bar */
  .site-header--scrolled {
    background: color-mix(in srgb, var(--bg-primary) 88%, transparent);
    border-bottom-color: var(--border-primary);
    box-shadow: 0 8px 28px -18px rgb(0 0 0 / 0.55);
  }

  .header-inner {
    /* Aligns exactly with the .studio body column at every viewport width */
    max-width: 76rem;
    margin-inline: auto;
    height: 4rem;
    /* Landscape notches on phones inset the left/right edges */
    padding-inline: max(clamp(1.25rem, 4vw, 3.5rem), env(safe-area-inset-left))
      max(clamp(1.25rem, 4vw, 3.5rem), env(safe-area-inset-right));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .brand-group {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    min-width: 0;
  }

  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    text-decoration: none;
    color: var(--text-primary);
    transition: transform 280ms var(--ease-smooth);
  }

  @media (hover: hover) {
    .brand-mark:hover {
      transform: translateX(2px);
    }
  }

  .brand-logo {
    width: 2.5rem;
    height: auto;
    flex: none;
    display: block;
    object-fit: contain;
    transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (hover: hover) {
    .brand-mark:hover .brand-logo {
      transform: scale(1.05);
    }
  }

  .brand-text {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }

  .brand-tagline {
    font-size: 0.625rem;
    font-weight: 300;
    color: var(--text-secondary);
  }

  .brand-name {
    font-family: var(--font-sans);
    font-size: 1rem;
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1;
  }

  .crumb-sep {
    width: 1px;
    height: 1rem;
    background: var(--border-primary);
    flex: none;
  }

  .crumb {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .crumb-parent {
    color: var(--text-secondary);
    text-decoration: none;
    transition: color 200ms ease;
  }

  @media (hover: hover) {
    .crumb-parent:hover {
      color: var(--text-primary);
    }
  }

  .crumb-slash {
    color: var(--text-muted);
  }

  .crumb-current {
    color: var(--text-primary);
  }

  .header-actions {
    display: flex;
    align-items: center;
    flex: none;
    gap: 0.625rem;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    flex: none;
    padding: 0.3rem 0.7rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--text-secondary);
    background: var(--bg-surface-subtle);
  }

  .status-dot {
    width: 0.4rem;
    height: 0.4rem;
    border-radius: 9999px;
    background: var(--text-muted);
  }

  .status-pill--live {
    color: var(--text-primary);
    border-color: color-mix(in srgb, var(--accent-teal) 50%, var(--border-primary));
  }

  .status-pill--live .status-dot {
    background: var(--accent-teal);
    box-shadow: 0 0 0 3px var(--accent-teal-soft);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    cursor: pointer;
    transition:
      transform 280ms var(--ease-smooth),
      border-color 200ms ease,
      background-color 200ms ease;
  }

  .icon-btn:active {
    transform: scale(0.95);
  }

  /* Transform/color hovers stick on touch — gate them to real pointers */
  @media (hover: hover) {
    .icon-btn:hover {
      border-color: var(--border-strong);
      transform: scale(1.04);
    }
  }

  /* Canonical phone breakpoint (matches .studio):
     shed the crumb, separator and tagline so brand + actions never collide */
  @media (max-width: 640px) {
    .header-inner {
      gap: 0.75rem;
    }

    .crumb,
    .crumb-sep,
    .brand-tagline {
      display: none;
    }

    .status-pill {
      padding-inline: 0.55rem;
    }
  }

  /* Very narrow handsets: two-line tagline space is already gone, keep the
     brand name legible at the expense of nothing else */
  @media (max-width: 380px) {
    .brand-logo {
      width: 2.1rem;
    }
  }

  @media (pointer: coarse) {
    .crumb-parent {
      display: inline-flex;
      align-items: center;
      min-height: 2.75rem;
    }
  }
</style>
