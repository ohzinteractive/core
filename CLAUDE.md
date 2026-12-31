# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

OHZI Core is a TypeScript WebGL/WebGPU graphics library built on top of [Three.js](https://github.com/mrdoob/three.js). It is not standalone — it is designed to be used within the [OHZI Boilerplate](https://github.com/ohzinteractive/boilerplate) project.

## Commands

```bash
yarn start          # Development watch mode (rollup -w -c)
yarn build          # Production build
yarn generate-types # Generate TypeScript declaration files
yarn fix-syntax     # Lint and auto-fix with ESLint
yarn upload         # Build, publish to npm, and create git tag
```

Code generation helpers:
```bash
yarn create-view
yarn create-scene
yarn create-component
yarn create-modal
yarn create-transition
```

Run from `core/`, they write into the boilerplate one level up. Each builds a plan with the `Scaffolder` in `tasks/_shared/scaffolding.mjs`, validates all of it, and only then writes, so a taken name or a missing anchor changes nothing; `--dry-run` prints the plan. Each script also exports its planner (`plan_view`, `plan_scene`, `plan_component`, `plan_modal`, `plan_transition`, `plan_import_model`, `plan_commit_object`); the ohzi-mcp server loads all but `plan_transition` from the project's core checkout to expose them as tools. `tests/tasks/anchors.test.ts` fails when an anchor they patch disappears from the app.

Tests (Vitest, two projects):
```bash
yarn test           # Everything
yarn test-unit      # Node tests: tests/**/*.test.ts
yarn test-browser   # Real GPU tests in headless Chromium: tests/**/*.browser.test.ts
```

Browser tests need Chromium once: `npx playwright install chromium`. Render mode tests run against `WebGPURenderer` twice, with the WebGPU backend and with `forceWebGL: true`, and assert the backend so a silent WebGL fallback cannot pass as WebGPU.

## Architecture

### Core Lifecycle

The frame loop is driven by **`RenderLoop`**, which calls lifecycle hooks in order each frame: `on_enter()` → `before_update()` → `update()` → `fixed_update()` → `on_pre_render()` → `on_post_render()` → `on_frame_end()` → `on_exit()`. Users extend **`BaseApplication`** to implement these hooks.

**`Graphics`** wraps the Three.js renderer and is the central rendering system. It manages render modes, material passes, render targets, blitting, and screenshot capture. Render modes (e.g. Unreal Bloom, Normal AO, VR) live in `src/render_mode/` and extend `BaseRender`.

**`Time`** provides `delta_time`, `elapsed_time`, `smooth_delta_time`, and a fixed timestep (`fixed_delta_time = 1/30`). **`OScreen`** tracks viewport dimensions and DPR.

### Scene & Camera

**`SceneManager`** manages Three.js Scene instances and handles disposal. **`AbstractScene`** (in `src/scenes/`) extends Three.js Scene with progressive loading states (regular and high-quality). **`CameraManager`** provides global access to the active camera and an optional VR spectator camera.

### Materials & Shaders

Every material in `src/` is TSL, so all of core runs on `WebGPURenderer` with both backends. Full screen passes extend **`BlitNodeMaterial`** (a `NodeMaterial`), and the rest extend `NodeMaterial`. There is no GLSL left. `tests/migration/no_glsl.test.ts` fails on any `.frag`/`.vert`/`.glsl` file, any module that builds a `ShaderMaterial`, and any GLSL step in the build or the tests. `tests/migration/published_types.test.ts` checks that the generated `types/` exports every name `src/index.ts` exports and that every relative import in it resolves. Materials keep the `uniforms.<name>.value` contract, so `Blitter` drives them all the same way. That covers `BlitNodeMaterial` (Blitter's default copy), `BoxBlurMaterial` and `BloomComposeMaterial`, which makes `BloomRender` WebGPU ready, plus `LuminosityHighPassMaterial`, `GaussianBlurMaterial`, `UnrealBloomComposeMaterial` and `AddMaterial`, which make `GaussianBlurrer` and `UnrealBloomRender` WebGPU ready. `NormalMaterial` is an unlit `NodeMaterial` (not a blit) used as a scene override, which makes `DebugNormalsRender` WebGPU ready; it tags its packed normals as sRGB with `colorSpaceToWorking` so the output conversion leaves them raw, like three's `MeshNormalNodeMaterial`. `ScreenSpaceTextureMaterial` is a `BlitNodeMaterial` with its own `vertexNode`, which places the quad in pixels from `_ScreenSpacePosition`, `_TextureSize` and `_ScreenSize`. It samples through `sample_main_tex`, so `Debug.draw_texture` shows render targets and regular textures upright. `Debug.draw_plane` and `draw_math_sphere` use 20% opaque `MeshBasicNodeMaterial`s, so the whole `Debug` layer runs on `WebGPURenderer`. `WorldImageMaterial` is a `NodeMaterial` (not a blit) behind `WorldImage` and `Text2D`: its `vertexNode` blends the regular view position with a screen aligned one by `_ScreenAligned`, and `_Scale` is a `Vector3` that the `size` setter keeps equal to the mesh scale. It sets `fog = false`, because node materials take scene fog by default and the GLSL material did not. `WorldImage.update_texture()` disposes the texture when its image changes size, because `WebGPURenderer` never resizes a GPU texture, and `Text2D` tags its canvas texture sRGB so text renders in its CSS color. `LineMaterial` is a `NodeMaterial` behind `Line`: its `vertexNode` moves each point to world space and pushes it by half of `_Thickness` across the line and the direction to the camera position (not the view direction, so a line far off axis looks thinner, as before), and it also sets `fog = false`. `Line.setup()` moves the line to a new geometry when the point count changes and disposes the old one, because `WebGPURenderer` never resizes a GPU buffer either, and it frees a geometry's buffers on its first `dispose()` only. `SDFTextMaterial` is a `NodeMaterial` behind `SDFTextBatch`: its `vertexNode` places each glyph quad with the per instance matrix (`transformsCol0..3`) and, like the GLSL, ignores the batch mesh transform. Its `fragmentNode` takes the median of the atlas channels and turns the distance into about one pixel of coverage through `dFdx`/`dFdy`, with a floor on the gradient because WGSL does not promise that dividing by zero gives infinity. It also sets `fog = false`. A WebGPU pipeline takes at most 8 vertex buffers (three requests no higher limit) and three makes one per non-interleaved attribute, so `SDFTextBatch` packs its seven per glyph attributes in one `InstancedInterleavedBuffer`. `DualFilteringBlurMaterial(upsample)` is a `BlitNodeMaterial` built from a table of taps, 5 to downsample and 8 to upsample, half a source texel (`0.5 / _Resolution`) per offset step, which makes `DualFilteringBlurrer` WebGPU ready; `new BloomRender(true)` blurs with it instead of the box `Blurrer`, for a much wider glow. The blurrer's first pass is a plain `Graphics.blit` copy, and its internal targets are sized in whole pixels, at least one, so an input under 16 pixels blurs to its average instead of rendering black on WebGL2. In browser tests, `readRenderTargetPixelsAsync` returns rows top down on WebGPU and bottom up on WebGL2, so tests compare read back pixels only for patterns that are symmetric top to bottom, and check orientation on the canvas. `DepthNormalMaterial` and `ClearDepthNormalMaterial` fill the `DepthAndNormalsRenderer` target (depth over the far plane in RG, a stereographic view space normal in BA, packed by `materials/deferred/depth_normal_encoding.ts`), and `DeferredPointLightMaterial` is a light volume `NodeMaterial` that reads it at `screenUV`, which makes `DeferredRender` WebGPU ready. `SSAOMaterial` reads the same target to compute occlusion (a 64 sample `uniformArray` kernel in a TSL `Loop`), and since its samples land between texels it decodes the four nearest texels (`texture.load`) and interpolates the depths itself: the texture filter returns 8 bit channels with only a few extra bits, which the RG packing scales by 255 wherever the high byte steps, enough to self occlude flat surfaces in diagonal bands. Reads at texel centers, like `DeferredPointLightMaterial`'s, are exact and can keep the filter. That exact read is the default; `new NormalAORender(use_ssaa, false)` (`SSAOMaterial(false)`) goes back to one filtered fetch per sample, which measured about 2.2x faster for the SSAO pass (3.0 vs 6.6 ms at 1080p on WebGPU) but bands flat surfaces. Then `SSAOComposeMaterial` darkens the scene with the occlusion, which makes `NormalAORender` WebGPU ready. Blits that sample a texture at computed points, not just at the quad UV, map them with `BlitNodeMaterial.texture_uv_at`, which applies the same top left origin flip for render targets. Node materials work in linear color on every target and the renderer applies the sRGB output conversion, so the old `USE_LINEAR_COLOR_SPACE` flags no longer change the shaders. Render targets must set `samples` to 4 for MSAA and to 0 for none. Never use 1 on WebGL2, which allocates multisampled storage for any count above 0, and the driver may round 1 up to 2 or more. On WebGPU 1 means no multisampling, and `UnrealBloomRender` sets it there on purpose: three keys render contexts by `samples` but not by color space, so with 0 its linear `main_RT` would share one with the default and sRGB targets, and whatever is drawn into both (such as the background in the depth and normals prepass) would recompile its pipeline on every switch.

### Asset Loading

`src/resource_loader/` has individual loaders (GLTF, textures, HDR, audio, fonts, etc.) based on `AbstractLoader`. `src/loaders/` wraps these in async batch loaders (`AsyncTexturesLoader`, `AsyncObjectsLoader`, etc.). **`ResourceContainer`** caches assets by URL to prevent duplicate loads.

### Build System

Rollup (`rollup.config.mjs`) bundles TypeScript to a single ES module (`build/index.mjs`) with sourcemaps and terser minification. TypeScript declarations in `types/` are generated: `yarn generate-types` deletes `types/` and runs `tsc` (declarations only, `rootDir: ./src`), and `yarn upload` runs it before publishing. Never edit `types/` by hand; change `src/` and regenerate. `src/` must not import from `types/`, or deleting it breaks the generation. The package entry points are `build/index.mjs` (module) and `types/index.d.ts` (types).

### Key Subdirectories

| Directory | Purpose |
|-----------|---------|
| `src/materials/` | Shader materials, deferred rendering |
| `src/resource_loader/` | Individual asset loaders |
| `src/loaders/` | Async batch loaders |
| `src/components/` | Renderable components (Grid, Text2D, WorldImage, SDF text) |
| `src/render_mode/` | Rendering strategies (Bloom, NormalAO, VR, Debug) |
| `src/render_utilities/` | Post-processing (blurring, depth/normals, blit) |
| `src/scenes/` | AbstractScene and loading state management |
| `src/view_components/` | UI layer abstraction with ViewManager and transitions |
| `src/raycast/` | Ray intersection utilities |
| `src/utilities/` | Math, easing, geometry, camera, image helpers |
| `src/action_sequencer/` | Event sequencing with interpolators |
| `src/shaders/` | Shared TSL shader nodes (the grid) |
| `docs/` | Markdown documentation for core classes |
