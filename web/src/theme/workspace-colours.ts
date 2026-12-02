/**
 * The colours a workspace can carry: the spec's fixed identity palette. Like the
 * data scales they identify something rather than style the interface. Dark
 * themes draw the spec's hex; light themes a deeper tint of the same hue that
 * keeps the mark at 3:1 or more on every light surface it sits on (the bar, a
 * selected row, cards and menus). `tag` is a name tinted in the colour: the
 * colour at 16% over the popover, its border at 40%.
 */
export const WORKSPACE_COLOURS = [
  {
    id: 'clay',
    label: 'Clay',
    swatch: 'bg-[#c36a4a] dark:bg-[#c9785b]',
    text: 'text-[#c36a4a] dark:text-[#c9785b]',
    tag: 'border-[#c36a4a]/40 bg-[color-mix(in_srgb,#c36a4a_16%,var(--popover))] text-[#c36a4a] dark:border-[#c9785b]/40 dark:bg-[color-mix(in_srgb,#c9785b_16%,var(--popover))] dark:text-[#c9785b]',
  },
  {
    id: 'amber',
    label: 'Amber',
    swatch: 'bg-[#ad7628] dark:bg-[#d9a55b]',
    text: 'text-[#ad7628] dark:text-[#d9a55b]',
    tag: 'border-[#ad7628]/40 bg-[color-mix(in_srgb,#ad7628_16%,var(--popover))] text-[#ad7628] dark:border-[#d9a55b]/40 dark:bg-[color-mix(in_srgb,#d9a55b_16%,var(--popover))] dark:text-[#d9a55b]',
  },
  {
    id: 'green',
    label: 'Green',
    swatch: 'bg-[#608e4b] dark:bg-[#7fb069]',
    text: 'text-[#608e4b] dark:text-[#7fb069]',
    tag: 'border-[#608e4b]/40 bg-[color-mix(in_srgb,#608e4b_16%,var(--popover))] text-[#608e4b] dark:border-[#7fb069]/40 dark:bg-[color-mix(in_srgb,#7fb069_16%,var(--popover))] dark:text-[#7fb069]',
  },
  {
    id: 'blue',
    label: 'Blue',
    swatch: 'bg-[#3086cf] dark:bg-[#5b9fd9]',
    text: 'text-[#3086cf] dark:text-[#5b9fd9]',
    tag: 'border-[#3086cf]/40 bg-[color-mix(in_srgb,#3086cf_16%,var(--popover))] text-[#3086cf] dark:border-[#5b9fd9]/40 dark:bg-[color-mix(in_srgb,#5b9fd9_16%,var(--popover))] dark:text-[#5b9fd9]',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatch: 'bg-[#9570cc] dark:bg-[#a07fd1]',
    text: 'text-[#9570cc] dark:text-[#a07fd1]',
    tag: 'border-[#9570cc]/40 bg-[color-mix(in_srgb,#9570cc_16%,var(--popover))] text-[#9570cc] dark:border-[#a07fd1]/40 dark:bg-[color-mix(in_srgb,#a07fd1_16%,var(--popover))] dark:text-[#a07fd1]',
  },
] as const;
