import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'facees',
  description:
    'On-device, real-time face analysis and effects — two runtimes, one JSON contract.',
  cleanUrls: true,
  lastUpdated: true,

  themeConfig: {
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Product', link: '/product/PRD' },
      { text: 'Engineering', link: '/engineering/SDD' },
      { text: 'Research', link: '/research/model-selection' },
    ],

    sidebar: [
      { text: 'Overview', link: '/' },
      {
        text: 'Product',
        items: [
          { text: 'BRD — Business Requirements', link: '/product/BRD' },
          { text: 'PRD — Product Requirements', link: '/product/PRD' },
        ],
      },
      {
        text: 'Engineering',
        items: [
          { text: 'SDD — Software Design', link: '/engineering/SDD' },
          { text: 'TSD — Technical Specification', link: '/engineering/TSD' },
        ],
      },
      {
        text: 'Research',
        items: [
          { text: 'Model Selection', link: '/research/model-selection' },
          {
            text: 'Experiments',
            link: '/research/experiments/README',
            items: [
              {
                text: 'EXP-001: YuNet CLI benchmark',
                link: '/research/experiments/001-yunet-cli-benchmark',
              },
            ],
          },
          {
            text: 'Case Study: Dual-Runtime Contract',
            link: '/research/case-studies/dual-runtime-contract',
          },
        ],
      },
      {
        text: 'Decisions',
        link: '/decisions/README',
        items: [
          {
            text: 'ADR-0001: Two runtimes, one contract',
            link: '/decisions/0001-two-runtimes-one-contract',
          },
        ],
      },
    ],

    socialLinks: [{ icon: 'github', link: 'https://github.com/Ikziriv/facees' }],

    editLink: {
      pattern: 'https://github.com/Ikziriv/facees/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },

    search: { provider: 'local' },
  },
})
