# Contributing

Thanks for taking an interest in Kıyı Şehri. The project is an early prototype, so focused bug reports and small, reviewable improvements are especially helpful.

## Report a bug

Open a GitHub issue and include:

- Browser and operating system
- Whether WebGPU is available in that browser
- Steps to reproduce the issue
- What you expected and what happened
- Console errors or a screenshot, if useful (remove personal information first)

## Propose a change

For substantial changes, open an issue first to discuss the approach. Keep pull requests focused, explain the player-facing effect, and mention any new assets or external dependencies. Do not submit copyrighted assets unless you have permission to redistribute them.

## Run and check the game

Use Node.js 18+ and a current WebGPU-capable browser:

```sh
node serve.mjs
```

Open <http://127.0.0.1:8765>, then run `node --check game.mjs` and `node --check serve.mjs`. For gameplay changes, verify the affected flow in the browser and include the steps you tested in your pull request.

## Style

Follow the existing vanilla JavaScript style. Avoid adding dependencies unless the change needs them and their runtime and licensing impact is explained.
