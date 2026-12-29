## Summary
Describe what changed and why. Link any related issue (`Closes #...`).

## Type of Change
- [ ] `feat`: New feature
- [ ] `fix`: Bug fix
- [ ] `perf`: Frame-rate, bundle size, or GPU memory optimization
- [ ] `refactor`: Internal code restructuring without behavior change
- [ ] `docs`: Documentation updates
- [ ] `test`: Adding or updating automated tests
- [ ] `chore`: Build tooling or dependency updates

## Architecture & Safety Checklist
- [ ] Existing save data (`metro-dash-3d-save-v2`) migrates cleanly via `sanitizeSaveData()`
- [ ] No private credentials, `.env` values, or secret tokens committed
- [ ] Server inputs validated and parameterized against SQL injection
- [ ] Zero unbounded `new THREE.*` allocations inside `update()` / `_step()`
- [ ] Browser listeners and Three.js geometries/textures clean up in `dispose()`

## Verification Run
Paste exact results from local verification:
```bash
npm run build
npm test
```
- `npm run build`: 
- `npm test`: 
- Viewports verified: [ ] Desktop `1440x900`  [ ] Tablet `768x1024`  [ ] Mobile Portrait `375x812`  [ ] Mobile Landscape `812x375`
