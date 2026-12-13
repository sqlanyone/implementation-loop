---
name: explainer
description: Make a local HTML explanation of a program, test, or design decision.
---

# Explain a concept

Use the learner's question and their current code.
Choose one small example that shows the cause of the result.
Check the example against the code.

Create a separate HTML file in the current session folder.
Keep the file outside `work/`.
Use a different file name for each explanation.

Put the styles, scripts, and diagrams in the file.
Use sample data. Do not use external services or external fonts.
Use system sans-serif and monospace fonts.
Match the pad colors in light and dark mode: `#F3F5F8` ground, `#FFFFFF` sheet, `#121721` ink, and `#1D4ED8` accent in light mode; `#0E1117` ground, `#1A202B` sheet, `#F2F5FA` ink, and `#7AA2FF` accent in dark mode.
Keep text contrast at 4.5:1 or higher and control border contrast at 3:1 or higher.
Limit prose lines to 68 characters. Use `tabular-nums` for counters and values.
Make buttons at least 24 by 24 CSS pixels. Support `prefers-reduced-motion` and `forced-colors`.
For inline SVG diagrams, use 1.6 px strokes, labels of 12 px or larger, one accent box for the active step, `role="img"`, and `aria-label`.

Show the initial state and the result.
For a sequence, show one step at a time.
Let the learner go forward and back at their own speed.
Keep the input visible. Show which line changed the result.
Use text labels for changes. Make each control accessible with the keyboard.

Open the file locally. Check the controls and the result.
Give the learner a link to the file.
Ask what they think will happen if an input changes.

See [HTML Effectiveness](https://github.com/ThariqS/html-effectiveness) for examples.
