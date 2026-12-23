/** Built-in looks. Each is an ordinary set of adjustments you can keep changing afterwards. */
export const LOOKS = [
  { name: 'Clean', recipe: { contrast: 12, highlights: -28, shadows: 22, whites: 8, vibrance: 14, clarity: 8 } },
  { name: 'Golden', recipe: { temperature: 22, tint: 4, highlights: -30, shadows: 16, vibrance: 10, grade: { shadows: [55, 12, 0], highlights: [75, 26, 0] } } },
  { name: 'Soft film', recipe: { contrast: -8, highlights: -22, saturation: -8, grain: 22, curves: { rgb: [[0, 6], [25, 24], [75, 78], [100, 97]] }, grade: { shadows: [215, 14, 0], highlights: [80, 16, 0] } } },
  { name: 'Deep', recipe: { exposure: -0.25, contrast: 24, highlights: -35, blacks: -14, vibrance: 12, clarity: 14, vignette: -22 } },
  { name: 'Coast', recipe: { highlights: -20, shadows: 14, vibrance: 12, mixer: { aqua: [-12, 14, 6], blue: [-14, 10, 4], orange: [0, 6, 4] }, grade: { shadows: [215, 22, 0], highlights: [65, 16, 0] } } },
  { name: 'Forest', recipe: { temperature: 6, contrast: 10, highlights: -30, mixer: { green: [14, -24, -10], yellow: [-10, -14, 0] }, grade: { shadows: [165, 16, 0] } } },
  { name: 'Faded', recipe: { contrast: -14, saturation: -24, blacks: 26, highlights: -18, curves: { rgb: [[0, 9], [50, 51], [100, 95]] } } },
  { name: 'Dusk', recipe: { exposure: -0.2, temperature: -16, highlights: -30, saturation: -6, grade: { shadows: [265, 34, 0], highlights: [40, 22, 0] } } },
  { name: 'Silver', recipe: { mono: true, contrast: 14, highlights: -20, shadows: 10, clarity: 10, grain: 16 } },
  { name: 'Red filter', recipe: { mono: true, contrast: 28, blacks: -16, clarity: 18, mixer: { blue: [0, 0, -65], aqua: [0, 0, -40], red: [0, 0, 25], orange: [0, 0, 20] } } },
];
