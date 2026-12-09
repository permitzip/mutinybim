# Smoke-test a packaged tool server

Run `npm run release:smoke-package` from the repository root. This packs
the tool server, its opt-in pack catalogue and their local dependencies,
then installs the tarballs into a fresh temp directory. Third-party
dependencies come from the public npm registry. It needs no package
publishing credentials and does not publish anything.

The probe launches the installed `mutinybim-mcp` bin over stdio in read-only
mode. It checks the core tool budget and uses the installed server to open
and summarize a synthetic model with one level. The JSON result includes
the Node, package and MCP server versions, the active tools and the model
revision. A failing command exits nonzero and names the failed stage.

This catches missing runtime dependencies and packaging errors that a
workspace install can hide. It does not test a private registry, a
remote model server, every opt-in pack, or a full editor install.
