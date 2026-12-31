# Changelog

## [3.8.1](https://github.com/PostHog/wizard/compare/v3.8.0...v3.8.1) (2026-12-31)


### Bug Fixes

* **tui:** keep model and repo text from driving the terminal ([#1741](https://github.com/PostHog/wizard/issues/1741)) ([3e9045e](https://github.com/PostHog/wizard/commit/3e9045e92c793f240a278465897008165b3c5b9a))

## [3.8.0](https://github.com/PostHog/wizard/compare/v3.7.0...v3.8.0) (2026-12-30)


### Features

* **analytics:** record the OS, CPU and terminal of each run ([#1728](https://github.com/PostHog/wizard/issues/1728)) ([d93aac1](https://github.com/PostHog/wizard/commit/d93aac1b91810b54460312224838ca14ec9f8f32))
* **analytics:** report the agent start after login and the stage a run ends in ([#1731](https://github.com/PostHog/wizard/issues/1731)) ([75c830c](https://github.com/PostHog/wizard/commit/75c830c05d55105375f4059eb8a22041234290aa))
* **warehouse:** offer data sources during the run instead of before it ([#1733](https://github.com/PostHog/wizard/issues/1733)) ([d437459](https://github.com/PostHog/wizard/commit/d437459f59477c539b25d5e76a9f5cf23c3b927b))


### Bug Fixes

* **detection:** ignore test-folder manifests when detecting a Python project ([#1736](https://github.com/PostHog/wizard/issues/1736)) ([961f190](https://github.com/PostHog/wizard/commit/961f19088834f5a2a9d0e17c562dcb6dadbc880a))
* **tui:** open Hacker News and audit doc links on every platform ([#1729](https://github.com/PostHog/wizard/issues/1729)) ([6254264](https://github.com/PostHog/wizard/commit/6254264dd181e27095a45f8ff22f11a2b2a02f2e))

## [3.7.0](https://github.com/PostHog/wizard/compare/v3.6.0...v3.7.0) (2026-12-28)


### Features

* **warehouse:** make the connect sources screen a menu ([#1724](https://github.com/PostHog/wizard/issues/1724)) ([a4aa69d](https://github.com/PostHog/wizard/commit/a4aa69d173256e51ea10d8a6e181de44bee3b231))

## [3.6.0](https://github.com/PostHog/wizard/compare/v3.5.1...v3.6.0) (2026-12-24)


### Features

* **error-tracking:** upload JVM sources for Java servers ([#1705](https://github.com/PostHog/wizard/issues/1705)) ([dcffdad](https://github.com/PostHog/wizard/commit/dcffdad9d7d0817739c945d3d1f4f34322e09ffc))
* **frameworks:** detect Bun apps and upload their source maps ([#1706](https://github.com/PostHog/wizard/issues/1706)) ([8aba558](https://github.com/PostHog/wizard/commit/8aba55810a0fcf3c231d4ea63642a8fc1947459e))
* **posthog-integration:** take Yes on the email offer to a test send in the same session ([#1716](https://github.com/PostHog/wizard/issues/1716)) ([4c5269c](https://github.com/PostHog/wizard/commit/4c5269c174a27e5ce6ff0d5b8d282dc8af4bd94f))
* **self-driving:** set up Self-driving without an agent ([#1720](https://github.com/PostHog/wizard/issues/1720)) ([2586767](https://github.com/PostHog/wizard/commit/25867678ada8abc7f51145cda5581da3f8dfdb47))
* **warehouse:** record how the connect sources screen ends ([#1718](https://github.com/PostHog/wizard/issues/1718)) ([df98892](https://github.com/PostHog/wizard/commit/df98892af3ded32c07e61640057bf86fcaa1427b))


### Bug Fixes

* **agent:** honor qualified Wizard tool denials in linear Pi runs ([#1717](https://github.com/PostHog/wizard/issues/1717)) ([d0ca762](https://github.com/PostHog/wizard/commit/d0ca762caca96a10de19f0051f482a5053e3d637))
* **detection:** detect browser apps whose lockfile is at the workspace root ([#1710](https://github.com/PostHog/wizard/issues/1710)) ([789797b](https://github.com/PostHog/wizard/commit/789797b574ee0e9fee306982b63c8588ab0a1e1b))
* **posthog-integration:** give the agent the Cloudflare Workers guide on Workers projects ([#1719](https://github.com/PostHog/wizard/issues/1719)) ([98ac6e3](https://github.com/PostHog/wizard/commit/98ac6e3afd83bca55acf24b87b9cdc9624226994))
* **skills:** don't fail a run when Windows locks a skill the run already installed ([#1712](https://github.com/PostHog/wizard/issues/1712)) ([f01bb42](https://github.com/PostHog/wizard/commit/f01bb42b3e2adf281da63129a221fdd57804cde7))


### Miscellaneous

* remove the email provider offer flag ([#1713](https://github.com/PostHog/wizard/issues/1713)) ([ceb7c97](https://github.com/PostHog/wizard/commit/ceb7c976c698dca4723f357b70fd5f28ff7d1d42))

## [3.5.1](https://github.com/PostHog/wizard/compare/v3.5.0...v3.5.1) (2026-12-15)


### Bug Fixes

* **discovery:** keep URLs and multi-line .env values out of parsed names ([#1674](https://github.com/PostHog/wizard/issues/1674)) ([16067e8](https://github.com/PostHog/wizard/commit/16067e873b300d1f7bec5b126f7429a32b06eaa9))

## [3.5.0](https://github.com/PostHog/wizard/compare/v3.4.1...v3.5.0) (2026-12-14)


### Features

* **hog:** have the agent ask PostHog to trust CI jobs that upload with hog ([#1658](https://github.com/PostHog/wizard/issues/1658)) ([715df5f](https://github.com/PostHog/wizard/commit/715df5f495601952da0f45e152e445d053599a29))
* **hog:** have the agent record the PostHog project for hog ([#1656](https://github.com/PostHog/wizard/issues/1656)) ([8932682](https://github.com/PostHog/wizard/commit/893268245e70fdb9e0f5a3b9daeee8940fe3ef39))
* **hog:** offer to install hog in place of posthog-cli ([#1657](https://github.com/PostHog/wizard/issues/1657)) ([c2229f1](https://github.com/PostHog/wizard/commit/c2229f15237b85f398153ce2197200bc1a194e84))
* **posthog-integration:** link detected data sources in the cloud run report ([#1543](https://github.com/PostHog/wizard/issues/1543)) ([1543148](https://github.com/PostHog/wizard/commit/154314854eb4ac5590b8470b43bbbead9f067f25))
* **warehouse-source:** pass ORM signals for catalog hints ([#1631](https://github.com/PostHog/wizard/issues/1631)) ([0bcc9ea](https://github.com/PostHog/wizard/commit/0bcc9ea93d20d791c304ca11630dfbc29690a5bf))


### Documentation

* link hog to its own repository ([#1703](https://github.com/PostHog/wizard/issues/1703)) ([0d3e19e](https://github.com/PostHog/wizard/commit/0d3e19ef1c101829905be48899161400c16c3b4e))

## [3.4.1](https://github.com/PostHog/wizard/compare/v3.4.0...v3.4.1) (2026-12-11)


### Bug Fixes

* **mcp-analytics:** close false-negative gaps in MCP server quick scan ([#1698](https://github.com/PostHog/wizard/issues/1698)) ([fefda9a](https://github.com/PostHog/wizard/commit/fefda9a5a316ce6625b287a65344fcb4c4a2442d))
* **mcp-analytics:** gate zero-candidate intro menu away from agent search ([#1697](https://github.com/PostHog/wizard/issues/1697)) ([57d9a7a](https://github.com/PostHog/wizard/commit/57d9a7a2c0b7d2160a5081ae91b06b7b6342b45f))
* never send a flag value as the command in flag requests ([#1675](https://github.com/PostHog/wizard/issues/1675)) ([240e82e](https://github.com/PostHog/wizard/commit/240e82e47f6105a946feb198da2c477d2d5239a2))
* **pi:** end a task's turn on complete_task ([#1689](https://github.com/PostHog/wizard/issues/1689)) ([b2d9f93](https://github.com/PostHog/wizard/commit/b2d9f93c3adf111995548ff3593194bd490aad73))
* **pi:** read no pi settings files during a Wizard run ([#1672](https://github.com/PostHog/wizard/issues/1672)) ([fdd6147](https://github.com/PostHog/wizard/commit/fdd6147f626a9852b4d8e17a0ed8ab6dae4b1cda))
* **security:** isolate SDK MCP config and block helper and proxy settings ([#1690](https://github.com/PostHog/wizard/issues/1690)) ([986e2aa](https://github.com/PostHog/wizard/commit/986e2aa9ba3319d195363b7c609c71dbc40da3fb))
* **settings:** skip Claude settings check on Pi runs ([#1691](https://github.com/PostHog/wizard/issues/1691)) ([533467a](https://github.com/PostHog/wizard/commit/533467a8046d09531775bd6362d4273a98ede148))


### Miscellaneous

* add team-wizard-docs as an owner on every CODEOWNERS rule ([#1694](https://github.com/PostHog/wizard/issues/1694)) ([2abc2de](https://github.com/PostHog/wizard/commit/2abc2de23e24998b2a4e3a1705473d58b5b7d70a))
* **deps:** remove unused dependencies ([#1696](https://github.com/PostHog/wizard/issues/1696)) ([0801bee](https://github.com/PostHog/wizard/commit/0801bee1b95f960d075fc4bcd00a24664e77f09c))

## [3.4.0](https://github.com/PostHog/wizard/compare/v3.3.2...v3.4.0) (2026-12-10)


### Features

* **analytics:** tag every event with the calling coding agent ([#1683](https://github.com/PostHog/wizard/issues/1683)) ([3b91d27](https://github.com/PostHog/wizard/commit/3b91d27bef3b991a62a38be70afa96e47778c6d4))
* build the archive hog runs and attach it to each release ([#1651](https://github.com/PostHog/wizard/issues/1651)) ([1c3ffc6](https://github.com/PostHog/wizard/commit/1c3ffc6b48422c8bbe484787b37cf16ee49c8195))
* **cli:** run a command line in-process with run(args) ([#1649](https://github.com/PostHog/wizard/issues/1649)) ([ac000b2](https://github.com/PostHog/wizard/commit/ac000b27edc5f50ffd8f52a425a82ed266798be2))
* **hog:** run every program on pi under a launcher ([#1654](https://github.com/PostHog/wizard/issues/1654)) ([3fadd94](https://github.com/PostHog/wizard/commit/3fadd94cca92bbc1623d1d49ffa4c4e2ae757232))
* make --no-telemetry and DO_NOT_TRACK stop all analytics ([#1673](https://github.com/PostHog/wizard/issues/1673)) ([f3562ff](https://github.com/PostHog/wizard/commit/f3562ff76b1d0ee983961a0513e919974ff0f530))
* name the launching program's command and tag its run ([#1650](https://github.com/PostHog/wizard/issues/1650)) ([8f97cbb](https://github.com/PostHog/wizard/commit/8f97cbbd3680dd6fe8f86625644c6b26dcf40e0c))
* point coding agents that start a setup to hog setup ([#1652](https://github.com/PostHog/wizard/issues/1652)) ([3970189](https://github.com/PostHog/wizard/commit/39701894f349b4e87db082596bcc2c354bdaa285))
* **tui:** report the run's status to the terminal (OSC 7501) ([#1677](https://github.com/PostHog/wizard/issues/1677)) ([fc7e220](https://github.com/PostHog/wizard/commit/fc7e220bac430e6967c992dd1e3e39d9cbcb50bb))
* **warehouse:** wizard-drawn connect screen for data sources ([#1680](https://github.com/PostHog/wizard/issues/1680)) ([6b915f9](https://github.com/PostHog/wizard/commit/6b915f91dcdceea80684a178cefd2553688ac43d))


### Bug Fixes

* **error-tracking:** write the project token when an existing init's variable is missing ([#1688](https://github.com/PostHog/wizard/issues/1688)) ([0eff0cd](https://github.com/PostHog/wizard/commit/0eff0cdf97a949dba223fef1f59ae41efdb1141e))
* **tui:** report tool runs' status and send the final status before teardown ([#1682](https://github.com/PostHog/wizard/issues/1682)) ([e1e13c2](https://github.com/PostHog/wizard/commit/e1e13c2e85efd767f7978530e18f52edb740862a))


### Documentation

* ask TUI PRs for real screenshots or a clip ([#1679](https://github.com/PostHog/wizard/issues/1679)) ([f7fe299](https://github.com/PostHog/wizard/commit/f7fe299eb7c29981e5af34ea9260e31275170ccf))
* point Warlock links to the npm package now the repo is internal ([#1685](https://github.com/PostHog/wizard/issues/1685)) ([7051cf2](https://github.com/PostHog/wizard/commit/7051cf27964b8b77c0f4480b6e6dcac0bf0ac634))


### Miscellaneous

* pin node 24.24.0 ([#1687](https://github.com/PostHog/wizard/issues/1687)) ([beacc62](https://github.com/PostHog/wizard/commit/beacc6285dc1333f1e5df18f813600f99922c148))

## [3.3.2](https://github.com/PostHog/wizard/compare/v3.3.1...v3.3.2) (2026-12-09)


### Bug Fixes

* **agent:** keep project-file writes from following links ([#1663](https://github.com/PostHog/wizard/issues/1663)) ([5e7efe3](https://github.com/PostHog/wizard/commit/5e7efe33b80309c0407d2b78b45637840b3ac9e6))
* **python:** read the Python version from project files ([#1662](https://github.com/PostHog/wizard/issues/1662)) ([5ba9d8d](https://github.com/PostHog/wizard/commit/5ba9d8ddb81a31026ec2afb9848aab0915ec3466))
* **settings:** run one settings preflight before every SDK query ([#1664](https://github.com/PostHog/wizard/issues/1664)) ([43c04cf](https://github.com/PostHog/wizard/commit/43c04cf3c78372ad60937d1b8979d2bde7707ab3))
* **warehouse-source:** connect sources through the PostHog connect page ([#1671](https://github.com/PostHog/wizard/issues/1671)) ([2f9fa66](https://github.com/PostHog/wizard/commit/2f9fa66e51e394c1767200d62f45bc2fccbc6a00))


### Performance Improvements

* **ai-observability:** pre-install unambiguous skill in posthog-integration ([#1666](https://github.com/PostHog/wizard/issues/1666)) ([94246b4](https://github.com/PostHog/wizard/commit/94246b417d36ce6a77784440a412cecfed59d38d))
* **ai-observability:** skip remote PostHog MCP setup in standalone runs ([#1667](https://github.com/PostHog/wizard/issues/1667)) ([177027c](https://github.com/PostHog/wizard/commit/177027cf373fac9839178efb8e1018611ebf6774))

## [3.3.1](https://github.com/PostHog/wizard/compare/v3.3.0...v3.3.1) (2026-12-07)


### Bug Fixes

* **discovery:** report a refused gateway token as a refused token ([#1661](https://github.com/PostHog/wizard/issues/1661)) ([2b70ac1](https://github.com/PostHog/wizard/commit/2b70ac11848c7906758d583558067549b512e5f1))

## [3.3.0](https://github.com/PostHog/wizard/compare/v3.2.0...v3.3.0) (2026-12-04)


### Features

* **programs:** run every program on Sonnet 5.5 at high by default ([#1644](https://github.com/PostHog/wizard/issues/1644)) ([0fbe829](https://github.com/PostHog/wizard/commit/0fbe829e60bca6676120a70d62573cc1483a6959))
* **switchboard:** set models and efforts through one override flag ([#1643](https://github.com/PostHog/wizard/issues/1643)) ([2235893](https://github.com/PostHog/wizard/commit/2235893271beee8af4933ea04bfe27cd4024e739))
* update `mcp add` and `mcp remove` commands to support GitHub Copilot CLI ([#319](https://github.com/PostHog/wizard/issues/319)) ([2693b5b](https://github.com/PostHog/wizard/commit/2693b5b1c1ac240ef58e5307b2f741d2e44feb56))
* **warehouse:** record the picked option intent on wizard_ask answered ([#1544](https://github.com/PostHog/wizard/issues/1544)) ([05d70cb](https://github.com/PostHog/wizard/commit/05d70cbd7eb9e07aec5aa5cc3f42bbffe574bf3e))


### Bug Fixes

* **email-offer:** lead the email question with what the user gets ([#1639](https://github.com/PostHog/wizard/issues/1639)) ([5692eef](https://github.com/PostHog/wizard/commit/5692eef4c36370f08a76d0af316bf8b7a7eaec71))
* **oauth:** try backup callback ports when the OS blocks a port ([#1364](https://github.com/PostHog/wizard/issues/1364)) ([2da06b5](https://github.com/PostHog/wizard/commit/2da06b52dc2f3a1d106df935df59cc340592276c))
* **posthog-integration:** skip the warehouse task without its scopes ([#1556](https://github.com/PostHog/wizard/issues/1556)) ([85236e9](https://github.com/PostHog/wizard/commit/85236e985e95cb62f9177800ff7da8a50e8c348f))
* **skills:** retry a locked skill folder rename on Windows ([#1646](https://github.com/PostHog/wizard/issues/1646)) ([294919c](https://github.com/PostHog/wizard/commit/294919cc3fa5625b6da6b866bd1d7c2cdf060c5f))


### Performance Improvements

* pre-install the AI observability skill and keep Task tools to linear runs ([#1617](https://github.com/PostHog/wizard/issues/1617)) ([7b7e50d](https://github.com/PostHog/wizard/commit/7b7e50d657122624d382bb3d36aced5fb5eb3fca))

## [3.2.0](https://github.com/PostHog/wizard/compare/v3.1.0...v3.2.0) (2026-12-02)


### Features

* **pi:** track mid-stream agent stream stalls ([#1618](https://github.com/PostHog/wizard/issues/1618)) ([2c46fda](https://github.com/PostHog/wizard/commit/2c46fda57456eaf2a9a8282eadc73888c8e31b90))
* **programs:** put every program on the shared project picker ([#1632](https://github.com/PostHog/wizard/issues/1632)) ([685a1c3](https://github.com/PostHog/wizard/commit/685a1c3eeaceeb3d3f11ee1a689471ab6c7930e8))

## [3.1.0](https://github.com/PostHog/wizard/compare/v3.0.0...v3.1.0) (2026-12-01)


### Features

* **skills:** load the SDK skill for the installed PostHog major, behind a flag ([#1580](https://github.com/PostHog/wizard/issues/1580)) ([974ba69](https://github.com/PostHog/wizard/commit/974ba695b3b888ee866c7760cb84392973a04c89))
* **telemetry:** track SDK version traits and upgrade posthog-node to v6 ([#1616](https://github.com/PostHog/wizard/issues/1616)) ([d78c285](https://github.com/PostHog/wizard/commit/d78c28590f4b28cbff013069cc060a764a2cd647))


### Bug Fixes

* **self-driving:** describe credit pricing in the learn deck ([#1601](https://github.com/PostHog/wizard/issues/1601)) ([dfec408](https://github.com/PostHog/wizard/commit/dfec408437ffa16505cba27d6ff6ace511677385))
* **skills:** read PostHog SDK versions from Gradle submodules and version catalogs ([#1636](https://github.com/PostHog/wizard/issues/1636)) ([61ac9c0](https://github.com/PostHog/wizard/commit/61ac9c0e39fea323b96fd224f9c4ea5f00ea4529))
* **skills:** refuse skill installs that pass through a link ([#1579](https://github.com/PostHog/wizard/issues/1579)) ([b4c7c61](https://github.com/PostHog/wizard/commit/b4c7c6173f49796bbe0c538566c061cc90940a37))
* **tui:** give the no-framework screen a way out and a manual setup link ([#1611](https://github.com/PostHog/wizard/issues/1611)) ([1f07684](https://github.com/PostHog/wizard/commit/1f07684bb1504621316458bf887efb53503540fe))
* **tui:** two-step failure screen for runs and logins, opt-in log report ([#1612](https://github.com/PostHog/wizard/issues/1612)) ([ae3685b](https://github.com/PostHog/wizard/commit/ae3685bc72782495854d184f188d63ac36adb674))

## [3.0.0](https://github.com/PostHog/wizard/compare/v2.100.0...v3.0.0) (2026-11-26)


### ⚠ BREAKING CHANGES

* remove --signup ([#1607](https://github.com/PostHog/wizard/issues/1607))
* sign up in the browser and remove account provisioning ([#1606](https://github.com/PostHog/wizard/issues/1606))

### Features

* **discovery:** offer a project choice when a model source sees several apps ([#1604](https://github.com/PostHog/wizard/issues/1604)) ([c240bf5](https://github.com/PostHog/wizard/commit/c240bf5a5de984d851366de32ed615aa1a6ba967))
* remove --signup ([#1607](https://github.com/PostHog/wizard/issues/1607)) ([74a40c5](https://github.com/PostHog/wizard/commit/74a40c5eaa8902e6e3f8d35c3b20a1173c3b9bcd))
* sign up in the browser and remove account provisioning ([#1606](https://github.com/PostHog/wizard/issues/1606)) ([e8b2c0c](https://github.com/PostHog/wizard/commit/e8b2c0c560c9953a08aa857b43141c9b5bb86957))


### Bug Fixes

* **error-tracking:** detect React Router 8 modes and pick the uploader from the build script ([#1598](https://github.com/PostHog/wizard/issues/1598)) ([0f9f8db](https://github.com/PostHog/wizard/commit/0f9f8db2f67da4f3d850fce7180cafe6c584d146))
* **gateway:** send a session id on Pi gateway requests ([#1597](https://github.com/PostHog/wizard/issues/1597)) ([e8f1cdb](https://github.com/PostHog/wizard/commit/e8f1cdbd8aa0ef242a6352701a1c5beb945b664b))
* **sdks:** follow SDK doc pins for Go, Rust, and KMP and update crate detection ([#1602](https://github.com/PostHog/wizard/issues/1602)) ([b88b1ef](https://github.com/PostHog/wizard/commit/b88b1ef60fd1b9085d0d8bc13ac798040d940700))

## [2.100.0](https://github.com/PostHog/wizard/compare/v2.99.0...v2.100.0) (2026-11-23)


### Features

* **cli:** add a test discovery mode ([#1590](https://github.com/PostHog/wizard/issues/1590)) ([831708e](https://github.com/PostHog/wizard/commit/831708e024aab98b31363bc1628d306c8e40fc00))
* **decisions:** run Decisions as a trait source, behind its flag ([#1589](https://github.com/PostHog/wizard/issues/1589)) ([1510a8f](https://github.com/PostHog/wizard/commit/1510a8f7afae55ec810f3eec8d2ce1ce42b7eee3))
* **discovery:** find the workspace root and the projects in one walk ([#1585](https://github.com/PostHog/wizard/issues/1585)) ([bf30229](https://github.com/PostHog/wizard/commit/bf30229526e80c342d907b5bd720783fd875cd17))
* **discovery:** pick one project per run on a plan screen ([#1588](https://github.com/PostHog/wizard/issues/1588)) ([c0e337a](https://github.com/PostHog/wizard/commit/c0e337a75d1772a8489270d1081acaf4eeaaf8b1))
* **discovery:** settle traits per project from every source ([#1586](https://github.com/PostHog/wizard/issues/1586)) ([77f1448](https://github.com/PostHog/wizard/commit/77f1448b2bdb807517e728774675f33213aa576f))
* **runner:** resolve skills for the run's own project ([#1587](https://github.com/PostHog/wizard/issues/1587)) ([79c2f45](https://github.com/PostHog/wizard/commit/79c2f455a7c533ffce61c550decc674ea25c20b8))


### Bug Fixes

* **detection:** read BOM package.json and stop malformed-file errors ([#1594](https://github.com/PostHog/wizard/issues/1594)) ([49df352](https://github.com/PostHog/wizard/commit/49df352a214ecc30965f6e0b421745dac878e506))
* **integration:** capture docs-site actions and declare packages an install couldn't add ([#1595](https://github.com/PostHog/wizard/issues/1595)) ([b55d176](https://github.com/PostHog/wizard/commit/b55d17668c2602be6507a390ba92ba092adb0641))

## [2.99.0](https://github.com/PostHog/wizard/compare/v2.98.0...v2.99.0) (2026-11-23)


### Features

* **analytics:** ask about the email provider after install ([#1508](https://github.com/PostHog/wizard/issues/1508)) ([a695952](https://github.com/PostHog/wizard/commit/a69595291dac47730668f3efcfa8a891560da687))
* **audit:** add the spend audit program ([#1528](https://github.com/PostHog/wizard/issues/1528)) ([a496915](https://github.com/PostHog/wizard/commit/a496915662ef292f196f10561217d04ba81e1a8e))


### Bug Fixes

* **email-offer:** say the last key exits and ignore keys while hidden ([#1591](https://github.com/PostHog/wizard/issues/1591)) ([3872773](https://github.com/PostHog/wizard/commit/387277362b836cae44602b304205d0f414c55e9c))
* **error-tracking-upload-source-maps:** find the Rust SDK under its 1.x crate name ([#1593](https://github.com/PostHog/wizard/issues/1593)) ([b9ffe67](https://github.com/PostHog/wizard/commit/b9ffe678e914691f160ab0415ddd1bca6738f59a))
* **mobile:** install at the version the SDK docs pin and keep existing installs ([#1574](https://github.com/PostHog/wizard/issues/1574)) ([ca425cd](https://github.com/PostHog/wizard/commit/ca425cd9f814b32bdb72fcba2d739a00a14a3e99))

## [2.98.0](https://github.com/PostHog/wizard/compare/v2.97.0...v2.98.0) (2026-11-19)


### Features

* **switchboard:** make the orchestrator permanent for the default flow ([#1561](https://github.com/PostHog/wizard/issues/1561)) ([2885dcb](https://github.com/PostHog/wizard/commit/2885dcb1211af4157fee6638d60e77754d43c831))


### Bug Fixes

* **wizard:** ignore quoted aborts and scope migration analytics ([#1575](https://github.com/PostHog/wizard/issues/1575)) ([0e1ea8c](https://github.com/PostHog/wizard/commit/0e1ea8c0fc89fbe2765e636ab4e16cbed8e34223))

## [2.97.0](https://github.com/PostHog/wizard/compare/v2.96.0...v2.97.0) (2026-11-18)


### Features

* **transactional-email:** add a command that sets up the first email send ([#1507](https://github.com/PostHog/wizard/issues/1507)) ([6bd1a27](https://github.com/PostHog/wizard/commit/6bd1a279335ad95daef7398b63e36a92c1537661))


### Bug Fixes

* **rust:** add the tls feature to the blocking-client install ([#1572](https://github.com/PostHog/wizard/issues/1572)) ([b779973](https://github.com/PostHog/wizard/commit/b7799730366f95c14b8db8e3a4e7e0ea98999716))
* **skills:** refuse a context-mill pin older than 1.67.0 ([#1576](https://github.com/PostHog/wizard/issues/1576)) ([e0cb6f4](https://github.com/PostHog/wizard/commit/e0cb6f4ecfd847325788a3f568b76243ff3f5a53))

## [2.96.0](https://github.com/PostHog/wizard/compare/v2.95.0...v2.96.0) (2026-11-17)


### Features

* **orchestrator:** read the step skills by name and complete them from the pack ([#1566](https://github.com/PostHog/wizard/issues/1566)) ([a5e776a](https://github.com/PostHog/wizard/commit/a5e776a9d2f59b5c1eadf30b8b59308ba3997684))

## [2.95.0](https://github.com/PostHog/wizard/compare/v2.94.0...v2.95.0) (2026-11-16)


### Features

* **orchestrator:** read the repackaged step skills behind wizard-agent-dag-skills ([#1559](https://github.com/PostHog/wizard/issues/1559)) ([555947b](https://github.com/PostHog/wizard/commit/555947b8ff3bd65bcb484afc332f615dc36f44d7))


### Bug Fixes

* **auth:** accept a user with no reachable current project ([#1563](https://github.com/PostHog/wizard/issues/1563)) ([39e6166](https://github.com/PostHog/wizard/commit/39e6166812974bff7a02e1ee6a94e786b5c21e2a))

## [2.94.0](https://github.com/PostHog/wizard/compare/v2.93.0...v2.94.0) (2026-11-13)


### Features

* **analytics:** report detected email providers and identify signup runs ([#1506](https://github.com/PostHog/wizard/issues/1506)) ([b311f2f](https://github.com/PostHog/wizard/commit/b311f2f2990aa0de15c2f58e90e5bb8de784b43c))
* **e2e-harness:** record the real TUI to an asciicast ([#1557](https://github.com/PostHog/wizard/issues/1557)) ([00c63a8](https://github.com/PostHog/wizard/commit/00c63a8b6d4398f1b0e431e1d92f19f21247eddc))
* **orchestrator:** queue a flow with no planner prompt from its frontmatter ([#1553](https://github.com/PostHog/wizard/issues/1553)) ([1097024](https://github.com/PostHog/wizard/commit/1097024708410e4bc9b211b79771b8487199c1d0))
* **programs:** bundle each orchestrator flow's agent prompts ([#1554](https://github.com/PostHog/wizard/issues/1554)) ([b715077](https://github.com/PostHog/wizard/commit/b71507732f116e8d0a497265689680a36be2ea81))
* **skills:** pick task skills with one shared resolver, behind wizard-agent-dag ([#1551](https://github.com/PostHog/wizard/issues/1551)) ([126ded2](https://github.com/PostHog/wizard/commit/126ded22a46680d2a9382378ff1211e280b72b33))
* **traits:** describe a project by its traits and hand the runner its match keys ([#1552](https://github.com/PostHog/wizard/issues/1552)) ([3032557](https://github.com/PostHog/wizard/commit/3032557b7ecd01adde5d397863b85173b2c1c129))

## [2.93.0](https://github.com/PostHog/wizard/compare/v2.92.1...v2.93.0) (2026-11-12)


### Features

* **tui:** add community tip linking the forum and Discord ([#1548](https://github.com/PostHog/wizard/issues/1548)) ([56b9098](https://github.com/PostHog/wizard/commit/56b9098275fae817de8a899b3668e3547df994c7))


### Bug Fixes

* **mcp:** install the direct MCP entry for Claude Code and Codex, never the AI plugin ([#1549](https://github.com/PostHog/wizard/issues/1549)) ([da4df45](https://github.com/PostHog/wizard/commit/da4df45dc26d5216eb1e0dacaa7758f2da169dc0))

## [2.92.1](https://github.com/PostHog/wizard/compare/v2.92.0...v2.92.1) (2026-11-10)


### Bug Fixes

* **detection:** keep a failed warehouse pass from ending the run ([#1547](https://github.com/PostHog/wizard/issues/1547)) ([edb261f](https://github.com/PostHog/wizard/commit/edb261f464d9466274639b980a2f87714bbcc037))
* **posthog-integration:** detect warehouse sources in headless runs ([#1545](https://github.com/PostHog/wizard/issues/1545)) ([372ce97](https://github.com/PostHog/wizard/commit/372ce97db05a1807afef9c3387c3b1a783b07159))

## [2.92.0](https://github.com/PostHog/wizard/compare/v2.91.2...v2.92.0) (2026-11-10)


### Features

* add wizard support command for PostHog Support ([#1539](https://github.com/PostHog/wizard/issues/1539)) ([017c760](https://github.com/PostHog/wizard/commit/017c7607b58c6c388b8b89a1042f8364403b01aa))
* **cli:** add --context-mill-version to pin skills to a release ([#1541](https://github.com/PostHog/wizard/issues/1541)) ([fdf3553](https://github.com/PostHog/wizard/commit/fdf35535ae06440b07f333737ba3726bc99593ea))
* **warehouse:** add the warehouse destination program ([#1521](https://github.com/PostHog/wizard/issues/1521)) ([876378d](https://github.com/PostHog/wizard/commit/876378d628ab222ef71e1c8c5ce1d190d7f4c5c5))

## [2.91.2](https://github.com/PostHog/wizard/compare/v2.91.1...v2.91.2) (2026-11-07)


### Bug Fixes

* keep package managers and global tools on the wizard's PATH ([#1537](https://github.com/PostHog/wizard/issues/1537)) ([50e6527](https://github.com/PostHog/wizard/commit/50e6527df9734fff32033706de78adc60332be16))

## [2.91.1](https://github.com/PostHog/wizard/compare/v2.91.0...v2.91.1) (2026-11-07)


### Bug Fixes

* avoid running project files as Python, Git, or other installed tools ([#1534](https://github.com/PostHog/wizard/issues/1534)) ([11bd632](https://github.com/PostHog/wizard/commit/11bd632a2cbaca27c469192097823c424b15c393))
* drop project bin folders from the wizard's PATH at startup ([#1536](https://github.com/PostHog/wizard/issues/1536)) ([e4bab9c](https://github.com/PostHog/wizard/commit/e4bab9c0cddeb1a35dbdfb9ff42e44b484b61cf7))

## [2.91.0](https://github.com/PostHog/wizard/compare/v2.90.1...v2.91.0) (2026-11-06)


### Features

* mcp analytics default run ([#1529](https://github.com/PostHog/wizard/issues/1529)) ([9bf57be](https://github.com/PostHog/wizard/commit/9bf57be480678eccb96b5439b1a16c5fc11863f7))

## [2.90.1](https://github.com/PostHog/wizard/compare/v2.90.0...v2.90.1) (2026-11-05)


### Bug Fixes

* **orchestrator:** cap bash commands and enforce task deadlines ([#1525](https://github.com/PostHog/wizard/issues/1525)) ([0f188c7](https://github.com/PostHog/wizard/commit/0f188c757850f781facbcd326427eb3ba087ab8b))

## [2.90.0](https://github.com/PostHog/wizard/compare/v2.89.0...v2.90.0) (2026-11-05)


### Features

* **mcp-analytics:** support Rust servers in the wizard command ([#1519](https://github.com/PostHog/wizard/issues/1519)) ([9a55731](https://github.com/PostHog/wizard/commit/9a557318acbee6468e4a188fec854aadcecb9ea0))
* **replay-vision:** show deploy and replay checks in the outro ([#1505](https://github.com/PostHog/wizard/issues/1505)) ([b3ee130](https://github.com/PostHog/wizard/commit/b3ee1307d481c3e964550bc26d29ca16c62d4ad6))


### Bug Fixes

* **agent:** match an [ABORT] reason the model decorated ([#1522](https://github.com/PostHog/wizard/issues/1522)) ([a222a6b](https://github.com/PostHog/wizard/commit/a222a6b0a565b53d146680ea2eac31cb834664a2))
* **agent:** tell a task agent to call complete_task next after publish_handoff ([#1468](https://github.com/PostHog/wizard/issues/1468)) ([e0fb703](https://github.com/PostHog/wizard/commit/e0fb70369deefef67490c458047d107c6d0d2636))
* **harness:** deliver typed keys after the last frame's effects run ([#1523](https://github.com/PostHog/wizard/issues/1523)) ([632e9a9](https://github.com/PostHog/wizard/commit/632e9a9ec74917b90760ef293cc8c7cd599e4990))
* **mcp-analytics:** suggest server apps before setup ([#1239](https://github.com/PostHog/wizard/issues/1239)) ([222e6fd](https://github.com/PostHog/wizard/commit/222e6fdf1173e6bef2f7ea7c31f63ab39b9edbad))

## [2.89.0](https://github.com/PostHog/wizard/compare/v2.88.0...v2.89.0) (2026-10-29)


### Features

* explain the source maps key prompt and that secret answers stay hidden ([#1496](https://github.com/PostHog/wizard/issues/1496)) ([6560d68](https://github.com/PostHog/wizard/commit/6560d686e0a2040c5ede183d1c6a2996f0727104))


### Bug Fixes

* check tls, api, certs ([#1501](https://github.com/PostHog/wizard/issues/1501)) ([d123906](https://github.com/PostHog/wizard/commit/d12390633bbcc1f3561edcdb34716eef2b86e9cb))
* **tui:** show an error icon on the busy screen headline ([#1494](https://github.com/PostHog/wizard/issues/1494)) ([cb7683e](https://github.com/PostHog/wizard/commit/cb7683e108e0e156701805deb1a17388a40c2048))

## [2.88.0](https://github.com/PostHog/wizard/compare/v2.87.0...v2.88.0) (2026-10-23)


### Features

* **skills:** remove the skills a run installed when it ends ([#1489](https://github.com/PostHog/wizard/issues/1489)) ([49ad13a](https://github.com/PostHog/wizard/commit/49ad13a6f52b82a92425b3b576bb24c135a4bf51))


### Bug Fixes

* except audit from event def write scope ([#1491](https://github.com/PostHog/wizard/issues/1491)) ([8f5b0d4](https://github.com/PostHog/wizard/commit/8f5b0d4e95f5021db32b1be13573d178f3f2d93c))
* **warehouse:** offer the seeded task only sources the CLI can connect ([#1457](https://github.com/PostHog/wizard/issues/1457)) ([1c96de6](https://github.com/PostHog/wizard/commit/1c96de6c3ca5ab29bcc1f909d232f41e74c92cec))

## [2.87.0](https://github.com/PostHog/wizard/compare/v2.86.0...v2.87.0) (2026-10-22)


### Features

* (refactor) create /services ([#1486](https://github.com/PostHog/wizard/issues/1486)) ([fef6747](https://github.com/PostHog/wizard/commit/fef6747d21887f1e38acbdcb7a9af9bfed00b1b7))
* **error-tracking:** link the source maps key page in the API key prompt ([#1484](https://github.com/PostHog/wizard/issues/1484)) ([fa09bd3](https://github.com/PostHog/wizard/commit/fa09bd3850d907328be1db55aae198fe46c98e51))

## [2.86.0](https://github.com/PostHog/wizard/compare/v2.85.0...v2.86.0) (2026-10-20)


### Features

* new mcp install for coding agents and account connections ([#1482](https://github.com/PostHog/wizard/issues/1482)) ([0a6b5ae](https://github.com/PostHog/wizard/commit/0a6b5ae075c9f892e7ba3196e9ed26322712a426))

## [2.85.0](https://github.com/PostHog/wizard/compare/v2.84.1...v2.85.0) (2026-10-19)


### Features

* **error-tracking:** build the project in the linear fallback prompt ([#1438](https://github.com/PostHog/wizard/issues/1438)) ([4a25085](https://github.com/PostHog/wizard/commit/4a25085819b6de13b1947c2ee5ce13660ffd8809))


### Bug Fixes

* **bounded-fs:** treat ECANCELED as a benign fs error ([#1477](https://github.com/PostHog/wizard/issues/1477)) ([d45afac](https://github.com/PostHog/wizard/commit/d45afac6362dba6224ffe3d2307ccf2953ea7326))
* stop declaring max output tokens ([#1479](https://github.com/PostHog/wizard/issues/1479)) ([c5aa9a8](https://github.com/PostHog/wizard/commit/c5aa9a8e23544a00d78503d79cbbea4ebe209c4e))

## [2.84.1](https://github.com/PostHog/wizard/compare/v2.84.0...v2.84.1) (2026-10-16)


### Bug Fixes

* **deps:** pin the pi suite to 1.1.0 so npm installs a matching set ([#1474](https://github.com/PostHog/wizard/issues/1474)) ([d1ababd](https://github.com/PostHog/wizard/commit/d1ababd93cd3fe7a20c75ef5756c04deba4c7d75))

## [2.84.0](https://github.com/PostHog/wizard/compare/v2.83.0...v2.84.0) (2026-10-16)


### Features

* **detection:** add the Decisions judgment service ([#1472](https://github.com/PostHog/wizard/issues/1472)) ([f8042ef](https://github.com/PostHog/wizard/commit/f8042efea081a3f4b628d882a14b09f47fdf4a27))
* **warehouse:** detect tools in every ecosystem the wizard installs into ([#1444](https://github.com/PostHog/wizard/issues/1444)) ([c288dcf](https://github.com/PostHog/wizard/commit/c288dcf0a4d63c669bb8c6726391012cc548f37c))
* **warehouse:** download the detector registry from posthog's tool catalog ([#1442](https://github.com/PostHog/wizard/issues/1442)) ([5730e67](https://github.com/PostHog/wizard/commit/5730e67d2e82874727937dc2e71028e310d82142))
* **warehouse:** share one codebase scan and report it to posthog ([#1443](https://github.com/PostHog/wizard/issues/1443)) ([029d5b0](https://github.com/PostHog/wizard/commit/029d5b0b00fde31d75c80b2e2019b42a52e3bbe9))


### Bug Fixes

* **self-driving:** ask before setup when the repo uses a different project ([#1453](https://github.com/PostHog/wizard/issues/1453)) ([8f33354](https://github.com/PostHog/wizard/commit/8f3335458dd585646f193b824654a8dba6cbd00c))

## [2.83.0](https://github.com/PostHog/wizard/compare/v2.82.0...v2.83.0) (2026-10-14)


### Features

* **agent:** end the run on the gateway's policy abort marker ([#1446](https://github.com/PostHog/wizard/issues/1446)) ([1e0be65](https://github.com/PostHog/wizard/commit/1e0be65f5d084e790c772c04a27b9d626f7cc6ee))
* **feature-flags:** add the wizard feature-flags command ([#1322](https://github.com/PostHog/wizard/issues/1322)) ([0a66b33](https://github.com/PostHog/wizard/commit/0a66b33a9d9dad6b3d6e7a49d03fcb7d6de4ff6c))
* **replay-vision:** run on pi with gpt-6-sol ([#1455](https://github.com/PostHog/wizard/issues/1455)) ([c72e078](https://github.com/PostHog/wizard/commit/c72e078f565252c331708b8f19963815cbfbdb0c))

## [2.82.0](https://github.com/PostHog/wizard/compare/v2.81.1...v2.82.0) (2026-10-12)


### Features

* **handoff:** publish_handoff mirrors the report into a PostHog notebook ([#1437](https://github.com/PostHog/wizard/issues/1437)) ([29c401f](https://github.com/PostHog/wizard/commit/29c401fdb642e2b0d01d1737c2cd4ccbcf653955))


### Bug Fixes

* **bounded-fs:** treat Windows UNKNOWN and EBUSY as benign fs errors ([#1436](https://github.com/PostHog/wizard/issues/1436)) ([52220a3](https://github.com/PostHog/wizard/commit/52220a3e60e4c14555fddef61afb0a8dc3b68b94))
* fail Pi setup runs when required resources are unavailable ([#1433](https://github.com/PostHog/wizard/issues/1433)) ([ce4fa0b](https://github.com/PostHog/wizard/commit/ce4fa0b1479331c425fcf98939971959726a61cb))
* **kmp:** use projectToken instead of deprecated apiKey in setup hint ([#1440](https://github.com/PostHog/wizard/issues/1440)) ([e88fb8a](https://github.com/PostHog/wizard/commit/e88fb8a8fae5f378ec0a3518e0b9bffb5a6650da))
* **orchestrator:** keep a delivered run report from failing the run ([#1425](https://github.com/PostHog/wizard/issues/1425)) ([0e5ec54](https://github.com/PostHog/wizard/commit/0e5ec541a4d7896ce7535d0b71afec94aa76a6b4))

## [2.81.1](https://github.com/PostHog/wizard/compare/v2.81.0...v2.81.1) (2026-10-08)


### Bug Fixes

* Shrink Mcp screens ([#1430](https://github.com/PostHog/wizard/issues/1430)) ([d5d2a55](https://github.com/PostHog/wizard/commit/d5d2a559812edd685e339d0e0a1b74d2a8aeb517))

## [2.81.0](https://github.com/PostHog/wizard/compare/v2.80.1...v2.81.0) (2026-10-07)


### Features

* drop the Slack connect step from the integration and MCP flows ([#1410](https://github.com/PostHog/wizard/issues/1410)) ([08c70dd](https://github.com/PostHog/wizard/commit/08c70ddf2e3fd28c9b57b85ca1d4fdd1cb607403))
* **mcp-analytics:** support Go and Ruby servers in the wizard command ([#1424](https://github.com/PostHog/wizard/issues/1424)) ([08df0a3](https://github.com/PostHog/wizard/commit/08df0a3e2f9a4bdd1127f383717678a3e988c671))
* **tui:** lead the exit line with the report's needs-attention items ([#1352](https://github.com/PostHog/wizard/issues/1352)) ([146c6b8](https://github.com/PostHog/wizard/commit/146c6b83752b2539033696002a3f6890e453459b))


### Bug Fixes

* **agent:** decide scoped rm in the shared bash fence  ([#1337](https://github.com/PostHog/wizard/issues/1337)) ([666c5c4](https://github.com/PostHog/wizard/commit/666c5c44c181ccb2fa09f1b21d1982a786535bd0))
* **agent:** show a security stop as itself, never the busy handoff ([#1420](https://github.com/PostHog/wizard/issues/1420)) ([4f0e42c](https://github.com/PostHog/wizard/commit/4f0e42cbe4bb57160a107e8f940174c77408c505))
* **cli:** end the run like Ctrl-C when the terminal closes (SIGHUP) ([#1416](https://github.com/PostHog/wizard/issues/1416)) ([675ad61](https://github.com/PostHog/wizard/commit/675ad61eeb7423687e16a6ab6b5b5e7a677efe2a))
* **e2e-harness:** exit tui-snapshots with the host's exit code ([#1341](https://github.com/PostHog/wizard/issues/1341)) ([f0d301e](https://github.com/PostHog/wizard/commit/f0d301e4dd59a83851cf03fb4e73ccbb28888b6b))
* **mcp:** report the MCP outcome when the results show, not on Enter ([#1415](https://github.com/PostHog/wizard/issues/1415)) ([3921605](https://github.com/PostHog/wizard/commit/3921605bf45803444cdc05eacf9e93465e337224))
* **mcp:** show a hint for invalid Claude Code settings JSON on plugin install ([#1366](https://github.com/PostHog/wizard/issues/1366)) ([72d0500](https://github.com/PostHog/wizard/commit/72d0500a745617aaea809a789b2da21bcfefcbfc))
* noramlize path for working directory ([#1259](https://github.com/PostHog/wizard/issues/1259)) ([e941407](https://github.com/PostHog/wizard/commit/e941407daa8a49ef48589acb740db25fcd818182))
* **orchestrator:** handle missing framework before skill preflight ([#1347](https://github.com/PostHog/wizard/issues/1347)) ([d3a68e8](https://github.com/PostHog/wizard/commit/d3a68e83b880aae4c3dacba02bf9de5f0fd04715))
* **pi:** tell task agents the wizard tools are not behind posthog_exec ([#1419](https://github.com/PostHog/wizard/issues/1419)) ([f604ebe](https://github.com/PostHog/wizard/commit/f604ebe42a7413e4c402c339a43b9e960f626e30))
* **programs:** record a caller cancel as a cancel outro, not a run failure ([#1418](https://github.com/PostHog/wizard/issues/1418)) ([9759faa](https://github.com/PostHog/wizard/commit/9759faa5662893a2843345a6de632b62501e6aad))
* **self-driving:** keep the GitHub gate working past the 1-hour token ([#1409](https://github.com/PostHog/wizard/issues/1409)) ([e072e68](https://github.com/PostHog/wizard/commit/e072e6813bb89bf6dffc64a2ac15fe90e89604ae))
* **telemetry:** fingerprint coded errors by code, name the blocked-only drain ([#1013](https://github.com/PostHog/wizard/issues/1013)) ([622aa92](https://github.com/PostHog/wizard/commit/622aa9290b0cda3c62fb4a23af03ca4ca3f61a91))
* **tui:** flush analytics before a screen's exit request ends the run ([#1417](https://github.com/PostHog/wizard/issues/1417)) ([3c8fe39](https://github.com/PostHog/wizard/commit/3c8fe39e633d0ae03e287a8352c72174639a7454))

## [2.80.1](https://github.com/PostHog/wizard/compare/v2.80.0...v2.80.1) (2026-10-05)


### Bug Fixes

* **agent:** deny .env files with SDK rules and skip project hooks ([#1408](https://github.com/PostHog/wizard/issues/1408)) ([1e1e56c](https://github.com/PostHog/wizard/commit/1e1e56c003712aa2087b6c5d2d5964cac06f35c4))
* **agent:** let wizard_ask re-collect a field the downstream call rejected ([#1367](https://github.com/PostHog/wizard/issues/1367)) ([690eae5](https://github.com/PostHog/wizard/commit/690eae5883a145f2eeb30494a30030c900faf72b))
* **orchestrator:** redact secrets from task remarks before capture ([#1412](https://github.com/PostHog/wizard/issues/1412)) ([2fea60d](https://github.com/PostHog/wizard/commit/2fea60db0b4064116b376da8aedc63596ca86247))
* **outro:** list every detected data source, not the ones the step skipped ([#1395](https://github.com/PostHog/wizard/issues/1395)) ([88a1761](https://github.com/PostHog/wizard/commit/88a17613bde87a4afa5890df374fda53b3543cda))

## [2.80.0](https://github.com/PostHog/wizard/compare/v2.79.1...v2.80.0) (2026-10-02)


### Features

* **error-tracking:** describe release linking for Python, Ruby and PHP ([#1399](https://github.com/PostHog/wizard/issues/1399)) ([fb790ab](https://github.com/PostHog/wizard/commit/fb790ab9777e218ec765ee37cc7fbd18cf3493e6))


### Bug Fixes

* **ask:** arm the wizard_ask timeout per question, not per request ([#1368](https://github.com/PostHog/wizard/issues/1368)) ([6cb4093](https://github.com/PostHog/wizard/commit/6cb4093ec7efc150853c7d9269e5109377344331))
* **harness:** tag pi's MCP user-agent with the running program ([#1404](https://github.com/PostHog/wizard/issues/1404)) ([7cdd92c](https://github.com/PostHog/wizard/commit/7cdd92c98ae83d10c32c78504facc08dcdeaec38))
* **tui:** bump ink to 7.1.1 to stop full-screen flicker ([#1406](https://github.com/PostHog/wizard/issues/1406)) ([3dd8c6f](https://github.com/PostHog/wizard/commit/3dd8c6f6a73aba4104713546042c2fd54b98a0f5))

## [2.79.1](https://github.com/PostHog/wizard/compare/v2.79.0...v2.79.1) (2026-09-29)


### Bug Fixes

* **agent:** tell a task agent publish_handoff is not its outcome ([#1360](https://github.com/PostHog/wizard/issues/1360)) ([e86e103](https://github.com/PostHog/wizard/commit/e86e103c3ab10b563d70e92d245bcd04d81c9ef5))
* **cli:** run the Node version check before loading dependencies ([#1397](https://github.com/PostHog/wizard/issues/1397)) ([91c5ab7](https://github.com/PostHog/wizard/commit/91c5ab73ca6440ecb7423c84e5e3b9181e8517ac))
* **tui:** fail fast with a coded error when stdin is not a TTY ([#1398](https://github.com/PostHog/wizard/issues/1398)) ([52f981f](https://github.com/PostHog/wizard/commit/52f981f6aa77d9945946ea8d1212e69b6a94ceb2))

## [2.79.0](https://github.com/PostHog/wizard/compare/v2.78.0...v2.79.0) (2026-09-29)


### Features

* **programs:** B2 surface shell — runProgram types and stub signatures ([#1307](https://github.com/PostHog/wizard/issues/1307)) ([92e6fe5](https://github.com/PostHog/wizard/commit/92e6fe5a7df866f808a9630706f10789a4b5bc1d))
* **programs:** B3 plumbing and tests — runProgram, adapter wiring, detection via runAgent ([#1308](https://github.com/PostHog/wizard/issues/1308)) ([527ef21](https://github.com/PostHog/wizard/commit/527ef210c6e711852d1df77c83cd486288632ab0))


### Bug Fixes

* **e2e-harness:** let the final result write replace the outro write ([#1340](https://github.com/PostHog/wizard/issues/1340)) ([da1e7ca](https://github.com/PostHog/wizard/commit/da1e7ca0031d0890ac9e3183d4c31da1f5a49104))
* enforce structured project detection on Luna and Haiku ([#1350](https://github.com/PostHog/wizard/issues/1350)) ([f31fbb5](https://github.com/PostHog/wizard/commit/f31fbb57cffb6a8e2420de81f07e2128a199919f))

## [2.78.0](https://github.com/PostHog/wizard/compare/v2.77.0...v2.78.0) (2026-09-25)


### Features

* synchronize Wizard CLI executions with WizardRun ([#1323](https://github.com/PostHog/wizard/issues/1323)) ([c6b90b0](https://github.com/PostHog/wizard/commit/c6b90b05ba7d3c0a4b9abd3aee41722415cb75ef))


### Bug Fixes

* **audit:** remove the audit ledger when the run settles ([#1336](https://github.com/PostHog/wizard/issues/1336)) ([e63b0ad](https://github.com/PostHog/wizard/commit/e63b0ad9d59776bd1b436f9ca953ba9bf03e579e))
* **audit:** singular counts and a stray period in the audit screens ([#1334](https://github.com/PostHog/wizard/issues/1334)) ([140af5d](https://github.com/PostHog/wizard/commit/140af5d161f66d9b21027a74e12f065b8d248331))
* **warehouse:** stop offering one database as two sources ([#1300](https://github.com/PostHog/wizard/issues/1300)) ([6f562a1](https://github.com/PostHog/wizard/commit/6f562a1c5944844ccee60b8319125e695dbbf5e0))
* **wizard-ask:** let one call carry a whole connector form ([#1319](https://github.com/PostHog/wizard/issues/1319)) ([fde4fac](https://github.com/PostHog/wizard/commit/fde4fac7858839c4244f453a8b4940fbab41d089))

## [2.77.0](https://github.com/PostHog/wizard/compare/v2.76.1...v2.77.0) (2026-09-23)


### Features

* allow AIO and Logs in default integrations ([#1235](https://github.com/PostHog/wizard/issues/1235)) ([32c6097](https://github.com/PostHog/wizard/commit/32c6097e6168a2b5f7cd40bcf5206fcbe9b25b51))


### Bug Fixes

* **mcp:** install the Codex plugin, and report the real cause when Codex fails ([#1295](https://github.com/PostHog/wizard/issues/1295)) ([8c65238](https://github.com/PostHog/wizard/commit/8c65238f8efbd46d73ae201bde0b5569e2fe7e54))
* **mcp:** register the marketplace before the Claude Code plugin install ([#1294](https://github.com/PostHog/wizard/issues/1294)) ([8c54c11](https://github.com/PostHog/wizard/commit/8c54c1110941a680db813da3d370cd517f6db53f))
* **orchestrator:** report the steps a failed dependency stopped ([#1275](https://github.com/PostHog/wizard/issues/1275)) ([0f62680](https://github.com/PostHog/wizard/commit/0f6268097c7754d043deb3c071abf8211fe80b28))
* retry project detection when agent output has no JSON ([#1305](https://github.com/PostHog/wizard/issues/1305)) ([001edb6](https://github.com/PostHog/wizard/commit/001edb6e4f32d8ff6c3699950fd2b07583ee2a8b))
* **skills:** attribute a scanner failure to the scan step, not extract ([#1280](https://github.com/PostHog/wizard/issues/1280)) ([0c72cd2](https://github.com/PostHog/wizard/commit/0c72cd2d699a9ff98481a8f7c1ea802555103ee7))
* **warehouse-sources:** deep-link BigQuery, whose credential is a file upload ([#1262](https://github.com/PostHog/wizard/issues/1262)) ([8677a59](https://github.com/PostHog/wizard/commit/8677a59bf1423b534b589583005056b025dbbf05))
* **warehouse:** bound the seeded data-source step to a few sources ([#1284](https://github.com/PostHog/wizard/issues/1284)) ([1d57216](https://github.com/PostHog/wizard/commit/1d57216e6cc71c515278b66c5e7fcf7020ad0484))

## [2.76.1](https://github.com/PostHog/wizard/compare/v2.76.0...v2.76.1) (2026-09-21)


### Bug Fixes

* **ai-observability:** allow headless runs ([#1285](https://github.com/PostHog/wizard/issues/1285)) ([e7e630f](https://github.com/PostHog/wizard/commit/e7e630fd14dd3e119bf74f18fd73e54fd16f1fce))

## [2.76.0](https://github.com/PostHog/wizard/compare/v2.75.0...v2.76.0) (2026-09-18)


### Features

* **audit:** stream audit progress as areas on the headless path ([#1263](https://github.com/PostHog/wizard/issues/1263)) ([b300b40](https://github.com/PostHog/wizard/commit/b300b40182b20b64f08402db769dcf7c8a45ce76))

## [2.75.0](https://github.com/PostHog/wizard/compare/v2.74.1...v2.75.0) (2026-09-17)


### Features

* add friendly mint failure recovery ([#1238](https://github.com/PostHog/wizard/issues/1238)) ([7aaf21c](https://github.com/PostHog/wizard/commit/7aaf21c0080f7bbe1a82362189844d820d5aa250))
* **error-tracking:** add the error-tracking program on the orchestrator flow ([#1185](https://github.com/PostHog/wizard/issues/1185)) ([632b80a](https://github.com/PostHog/wizard/commit/632b80aa2aa149884b86d4a98a60c7f00e13597d))
* move AI Observability to Sol medium ([#1255](https://github.com/PostHog/wizard/issues/1255)) ([ad5a8bf](https://github.com/PostHog/wizard/commit/ad5a8bfd1135a0b5398907ae351426c8f72b88e4))
* **posthog-integration:** detect existing PostHog, surface the other commands ([#1190](https://github.com/PostHog/wizard/issues/1190)) ([1b34483](https://github.com/PostHog/wizard/commit/1b344836e9b186b7da96ddd9f992a3337136e845))


### Bug Fixes

* finish legacy gateway cleanup ([#1250](https://github.com/PostHog/wizard/issues/1250)) ([e88050d](https://github.com/PostHog/wizard/commit/e88050da988309f61049d8acb40f55ee7df4e81f))
* **oauth:** explain oversized browser headers ([#1253](https://github.com/PostHog/wizard/issues/1253)) ([be2bcd2](https://github.com/PostHog/wizard/commit/be2bcd2870a3362bc471f2633099b91b0ac0e7e7))
* **orchestrator:** carry the data-source next steps onto the outro ([#1234](https://github.com/PostHog/wizard/issues/1234)) ([d254f3a](https://github.com/PostHog/wizard/commit/d254f3aa919d1b8c5830ebc3b1f15b8bcaf376c5))
* **orchestrator:** don't report a declined task as a started task ([#1216](https://github.com/PostHog/wizard/issues/1216)) ([a7b77e6](https://github.com/PostHog/wizard/commit/a7b77e65b72817ed080a5c3f2ba7544019eb33ae))
* **orchestrator:** name complete_task's nested handoff in its description ([#1220](https://github.com/PostHog/wizard/issues/1220)) ([fe9751e](https://github.com/PostHog/wizard/commit/fe9751ebf25dca1c5c2134771f6b4d920e5073d1))
* **pi:** name why an agent run aborted ([#1249](https://github.com/PostHog/wizard/issues/1249)) ([24d39a3](https://github.com/PostHog/wizard/commit/24d39a3ecf0371cac50cf0e72021188b3380c4de))
* separate CI gateway and PostHog credentials ([#1240](https://github.com/PostHog/wizard/issues/1240)) ([662f54d](https://github.com/PostHog/wizard/commit/662f54da548b3851f26b201f9c06c9ddf8e5b344))
* **tui:** mask a vaulted answer as the user types it ([#1248](https://github.com/PostHog/wizard/issues/1248)) ([a490788](https://github.com/PostHog/wizard/commit/a4907889199878a2868cf21eff10fd21e3735efe))
* **tui:** name what Esc discards in the ask overlay ([#1208](https://github.com/PostHog/wizard/issues/1208)) ([a56d03b](https://github.com/PostHog/wizard/commit/a56d03b9f443a2806596679d7eaaeed9bed1e348))
* **warehouse:** give the standalone command the same credential ask timeout ([#1214](https://github.com/PostHog/wizard/issues/1214)) ([a23f6dc](https://github.com/PostHog/wizard/commit/a23f6dc46141ea1d315279555625b299f58ebeda))
* **wizard-ask:** infer a question's kind when a call omits it ([#1258](https://github.com/PostHog/wizard/issues/1258)) ([7938a50](https://github.com/PostHog/wizard/commit/7938a50b04c39c33f18fd7b16198fcfc3ce0e165))
* **wizard-ask:** return an explicit cancellation outcome, not a sentinel ([#1218](https://github.com/PostHog/wizard/issues/1218)) ([f3343b2](https://github.com/PostHog/wizard/commit/f3343b24ededa50fd707fdac99e8a88f6850fabd))

## [2.74.1](https://github.com/PostHog/wizard/compare/v2.74.0...v2.74.1) (2026-09-10)


### Bug Fixes

* **health:** warn only for skills and gateway failures ([#1236](https://github.com/PostHog/wizard/issues/1236)) ([d2d757d](https://github.com/PostHog/wizard/commit/d2d757dce1b36167e2f2fa4ef4d4d1c22fbc01df))
* **models:** pin every model to an effort the mint allows ([#1244](https://github.com/PostHog/wizard/issues/1244)) ([538e052](https://github.com/PostHog/wizard/commit/538e052a551a31d8e105adea959909b9e545942d))

## [2.74.0](https://github.com/PostHog/wizard/compare/v2.73.2...v2.74.0) (2026-09-09)


### Features

* **ci:** accept a wizard-app gateway token under --ci ([#1225](https://github.com/PostHog/wizard/issues/1225)) ([251aabb](https://github.com/PostHog/wizard/commit/251aabb3b87a26d061bc2ede7b7aa212e528cfef))
* **gateway:** code and report a refused mint ([#1222](https://github.com/PostHog/wizard/issues/1222)) ([0929ab5](https://github.com/PostHog/wizard/commit/0929ab5ff06be1ddec7c5b9a85da344a12ffcddf))
* **gateway:** re-mint once and resume on a 401 from an aged bearer ([#1224](https://github.com/PostHog/wizard/issues/1224)) ([fd710c0](https://github.com/PostHog/wizard/commit/fd710c00c95b2fd5a39ed4dfdfefcb8276a38c0e))
* **gateway:** stop falling back to the legacy gateway ([#1221](https://github.com/PostHog/wizard/issues/1221)) ([44410f3](https://github.com/PostHog/wizard/commit/44410f3c9353657f813fa837fa4ec4f09b1db39d))


### Bug Fixes

* **ci:** fall back to the legacy gateway under --ci ([#1241](https://github.com/PostHog/wizard/issues/1241)) ([90d3e97](https://github.com/PostHog/wizard/commit/90d3e972eefc7946f1d6563f9f497a9e9fa37615))
* **models:** follow the gateway's mint allowlist ([#1228](https://github.com/PostHog/wizard/issues/1228)) ([5b91786](https://github.com/PostHog/wizard/commit/5b91786c98d59c00d1e313012fb0c61d800cd828))

## [2.73.2](https://github.com/PostHog/wizard/compare/v2.73.1...v2.73.2) (2026-09-09)


### Bug Fixes

* **ci:** pin patched pnpm across release tooling ([#1230](https://github.com/PostHog/wizard/issues/1230)) ([8909d86](https://github.com/PostHog/wizard/commit/8909d86f8c1ecf4e35d4ba65ea9db506369009a8))
* declare ai_product in the v2 gateway properties blob ([#1217](https://github.com/PostHog/wizard/issues/1217)) ([1dfde04](https://github.com/PostHog/wizard/commit/1dfde0402a85d052395413fefd204d7fd67e1142))

## [2.73.1](https://github.com/PostHog/wizard/compare/v2.73.0...v2.73.1) (2026-09-07)


### Bug Fixes

* **replay-vision:** stop reporting unsupported-platform aborts as errors ([#1138](https://github.com/PostHog/wizard/issues/1138)) ([6526e29](https://github.com/PostHog/wizard/commit/6526e29c04fe0de0210775fdd6cd3cc2feab50d5))

## [2.73.0](https://github.com/PostHog/wizard/compare/v2.72.0...v2.73.0) (2026-09-04)


### Features

* fallback to aws after github retries for context mill downloads ([#1206](https://github.com/PostHog/wizard/issues/1206)) ([4f0ad4f](https://github.com/PostHog/wizard/commit/4f0ad4fc829274aec6d6efcbbdc9bc61f18a30b8))


### Bug Fixes

* **skills:** don't retry non-retryable download statuses ([#829](https://github.com/PostHog/wizard/issues/829)) ([14338c1](https://github.com/PostHog/wizard/commit/14338c1f4f8ae14f3bb9f4f1de7284f018914e19))

## [2.72.0](https://github.com/PostHog/wizard/compare/v2.71.0...v2.72.0) (2026-09-03)


### Features

* **self-driving:** show a one-time login link on the GitHub gate for provisioning signups ([#1186](https://github.com/PostHog/wizard/issues/1186)) ([8f4d523](https://github.com/PostHog/wizard/commit/8f4d523f2050056977144d1a42f3f91aa01b62e1))


### Bug Fixes

* keep fetch on HTTP/1.1 so Node 26 does not exit the wizard mid-run ([#1203](https://github.com/PostHog/wizard/issues/1203)) ([b75540b](https://github.com/PostHog/wizard/commit/b75540b174565ebec586f658233fe0f69f1e8b66))
* **mcp-analytics:** accept CI region option ([#1187](https://github.com/PostHog/wizard/issues/1187)) ([fa4d1c4](https://github.com/PostHog/wizard/commit/fa4d1c4c43d42d950420d5875ae0ff8747c141ee))
* **orchestrator:** name the model allow-list where enqueue_task picks it ([#1194](https://github.com/PostHog/wizard/issues/1194)) ([e62eb38](https://github.com/PostHog/wizard/commit/e62eb386ad3d9d03d94fc5b9b2c8db180e6f09a4))
* **orchestrator:** record why an agent reported a task 'not needed' ([#1195](https://github.com/PostHog/wizard/issues/1195)) ([821023a](https://github.com/PostHog/wizard/commit/821023a8387747716117d304fc4438298b0e41f7))
* **privacy:** stamp wizard_ai_sdk_detected after auth instead of at consent time ([#1184](https://github.com/PostHog/wizard/issues/1184)) ([41a9a55](https://github.com/PostHog/wizard/commit/41a9a552e150c39d84005aa525913fe81190a3a7))

## [2.71.0](https://github.com/PostHog/wizard/compare/v2.70.1...v2.71.0) (2026-09-01)


### Features

* **gateway:** record a successful mint in the run log ([#1179](https://github.com/PostHog/wizard/issues/1179)) ([b6f6e42](https://github.com/PostHog/wizard/commit/b6f6e42791029d5369a03c335d2148b2692a3c75))
* **self-driving:** gate GitHub on a screen before the agent runs ([#1178](https://github.com/PostHog/wizard/issues/1178)) ([2360b82](https://github.com/PostHog/wizard/commit/2360b8207944fd36491ff71eac0de2cffc7fe410))
* **tui:** show a red notice when the terminal is too small ([#1181](https://github.com/PostHog/wizard/issues/1181)) ([bd839d3](https://github.com/PostHog/wizard/commit/bd839d34cf2b6cfa7ca975a0a2ee203172f961d5))


### Bug Fixes

* **agent:** isolate CLAUDE_CONFIG_DIR so a stored Claude login cannot 401 the run ([#1180](https://github.com/PostHog/wizard/issues/1180)) ([919e7d1](https://github.com/PostHog/wizard/commit/919e7d15089499901fa2717bf4098c3d6b01e0ad))
* **agent:** report a dropped PostHog MCP server, and stop promising tools a run does not have ([#1168](https://github.com/PostHog/wizard/issues/1168)) ([7943eb1](https://github.com/PostHog/wizard/commit/7943eb139ce488e9bb13549274a4b0fb8d3a7904))
* **auth:** refresh the OAuth access token before each agent run ([#1176](https://github.com/PostHog/wizard/issues/1176)) ([fdf6d4e](https://github.com/PostHog/wizard/commit/fdf6d4e21e83f1898b96a0231bb6aca92e7dcc9a))
* **self-driving:** drop replay from the step 4 native sources ([#1174](https://github.com/PostHog/wizard/issues/1174)) ([2ca84f3](https://github.com/PostHog/wizard/commit/2ca84f3b6b33803a2f97216987faa364c805a309))

## [2.70.1](https://github.com/PostHog/wizard/compare/v2.70.0...v2.70.1) (2026-08-31)


### Bug Fixes

* **tui:** don't let wizard_ask submit an empty required field ([#1171](https://github.com/PostHog/wizard/issues/1171)) ([a2b492b](https://github.com/PostHog/wizard/commit/a2b492bdc0b068602bb743d8e3f578b51c3fb0ff))
* **warehouse:** route Firebase source setup to the browser, not the CLI ([#1149](https://github.com/PostHog/wizard/issues/1149)) ([7debc38](https://github.com/PostHog/wizard/commit/7debc38d3256c40e8e89d22819df2e20b1eb23d4))

## [2.70.0](https://github.com/PostHog/wizard/compare/v2.69.0...v2.70.0) (2026-08-31)


### Features

* **privacy:** disclose the dependency scan and let users decline sharing ([#1099](https://github.com/PostHog/wizard/issues/1099)) ([dc65104](https://github.com/PostHog/wizard/commit/dc65104f55a4b5012c91fff0788f0b21627dbab8))

## [2.69.0](https://github.com/PostHog/wizard/compare/v2.68.0...v2.69.0) (2026-08-28)


### Features

* **gateway:** tag events with the gateway edition and fail hollow runs ([#1165](https://github.com/PostHog/wizard/issues/1165)) ([db0c556](https://github.com/PostHog/wizard/commit/db0c556fedd1cc2bf012e28e369d5b22b9ebb482))


### Bug Fixes

* **gateway:** route v2 openai calls over the responses api ([#1166](https://github.com/PostHog/wizard/issues/1166)) ([a8c3ef1](https://github.com/PostHog/wizard/commit/a8c3ef1f21a764f0189b93b27591cc0cd1ef4d56))

## [2.68.0](https://github.com/PostHog/wizard/compare/v2.67.0...v2.68.0) (2026-08-28)


### Features

* **e2e:** let the e2e harness drive the warehouse flow ([#1152](https://github.com/PostHog/wizard/issues/1152)) ([0b87fc8](https://github.com/PostHog/wizard/commit/0b87fc8f97fa76ab9f9de39b9c9f848fc0e39b84))
* **gateway:** use server-minted scoped tokens for model calls ([#1130](https://github.com/PostHog/wizard/issues/1130)) ([dc32339](https://github.com/PostHog/wizard/commit/dc32339cdfaf7aa8064de88d504acf9092c58750))
* **telemetry:** stamp wizard_ask outcome events with the ask subject ([#1162](https://github.com/PostHog/wizard/issues/1162)) ([d1cce49](https://github.com/PostHog/wizard/commit/d1cce49244e9462861220c03d317858cf95bef63))
* **wizard-ci:** let a PR comment pin the context-mill ref ([#1153](https://github.com/PostHog/wizard/issues/1153)) ([b494975](https://github.com/PostHog/wizard/commit/b4949755db48c9f10484634446f69b8d05edf424))


### Bug Fixes

* **warehouse-e2e:** stop the secret rule refusing every credential question ([#1161](https://github.com/PostHog/wizard/issues/1161)) ([f0e024d](https://github.com/PostHog/wizard/commit/f0e024d301dcdb53587e06fbf51e01d1cd06e5b2))

## [2.67.0](https://github.com/PostHog/wizard/compare/v2.66.0...v2.67.0) (2026-08-27)


### Features

* export handoffs to host paths ([#1141](https://github.com/PostHog/wizard/issues/1141)) ([216ffac](https://github.com/PostHog/wizard/commit/216ffacbb04995c647df0afd03743a2a38bbb0be))
* stable error catalog with machine-readable error codes ([#1148](https://github.com/PostHog/wizard/issues/1148)) ([25be176](https://github.com/PostHog/wizard/commit/25be176ad5ea0f295aeb13c5468e003ed0d61366))

## [2.66.0](https://github.com/PostHog/wizard/compare/v2.65.0...v2.66.0) (2026-08-26)


### Features

* **warehouse:** cover 258 warehouse source kinds ([#1145](https://github.com/PostHog/wizard/issues/1145)) ([e5cafaa](https://github.com/PostHog/wizard/commit/e5cafaa1968f7dd5dc25251cfeb5a432c699a03e))


### Bug Fixes

* **mcp:** drop feature-selection menus, surface the editor's login command ([#1122](https://github.com/PostHog/wizard/issues/1122)) ([e9e407f](https://github.com/PostHog/wizard/commit/e9e407f85f3fdc1cd2b1dbde203fa9a96dae7d56))
* **orchestrator:** take warehouse consent at seed time, and name every skip ([#1147](https://github.com/PostHog/wizard/issues/1147)) ([bcf1052](https://github.com/PostHog/wizard/commit/bcf10523a12c6b996618e174f9b4235555385576))
* **warehouse:** make check_env_keys agree with the source detector ([#1144](https://github.com/PostHog/wizard/issues/1144)) ([d6f1937](https://github.com/PostHog/wizard/commit/d6f1937c9ec01e4f434bac8a271424c2b78aadf5))
* **wizard-ask:** count the batching nudge per subject, not per run ([#1146](https://github.com/PostHog/wizard/issues/1146)) ([ba774ab](https://github.com/PostHog/wizard/commit/ba774ab27db0a499b0e9a2c4aee40b3572a2d8e3))

## [2.65.0](https://github.com/PostHog/wizard/compare/v2.64.1...v2.65.0) (2026-08-24)


### Features

* add Elixir framework support ([#946](https://github.com/PostHog/wizard/issues/946)) ([b8b8aa6](https://github.com/PostHog/wizard/commit/b8b8aa6212b98af1d710c6edc46d882caf649ff3))
* add Go framework support ([#945](https://github.com/PostHog/wizard/issues/945)) ([50965d7](https://github.com/PostHog/wizard/commit/50965d7ae98eaf5f18b4f02f91097566cc9734b7))
* add Java framework support ([#948](https://github.com/PostHog/wizard/issues/948)) ([c56a894](https://github.com/PostHog/wizard/commit/c56a894ca7753f4d25da837de208b3d504267f6f))
* add Rust framework support ([#947](https://github.com/PostHog/wizard/issues/947)) ([9b768a0](https://github.com/PostHog/wizard/commit/9b768a01a84e4efcba5e899692b6668b7a123411))
* **metrics:** add `wizard metrics` program (runs the context-mill metrics skill) ([#1102](https://github.com/PostHog/wizard/issues/1102)) ([9f45ef5](https://github.com/PostHog/wizard/commit/9f45ef520f8fab4fcc24c08c0f9ae754888c0121))
* new local flags ([#1125](https://github.com/PostHog/wizard/issues/1125)) ([b91dbe8](https://github.com/PostHog/wizard/commit/b91dbe88f8b537d847eefb857b6c8bac17b4c37b))


### Bug Fixes

* adding analytics tags to blindspots and other stuff ([#1119](https://github.com/PostHog/wizard/issues/1119)) ([1b4fd5c](https://github.com/PostHog/wizard/commit/1b4fd5c777acd633a22c1c517a99c9dbd10e9a74))
* **e2e:** read pubspec dependencies in the result JSON ([#1113](https://github.com/PostHog/wizard/issues/1113)) ([56b1aa5](https://github.com/PostHog/wizard/commit/56b1aa59344e15fb39d6738ee9fefb671b5290c9))
* fix smoke test ([#1126](https://github.com/PostHog/wizard/issues/1126)) ([f0f123f](https://github.com/PostHog/wizard/commit/f0f123f9660d446ba5b62a9baf5a55b1d204c3d4))
* **orchestrator:** pause Write/Edit while a task's wizard_ask is open ([#1133](https://github.com/PostHog/wizard/issues/1133)) ([841d3ad](https://github.com/PostHog/wizard/commit/841d3ad6b31e5f0ce02940ba3381e068cf039967))
* **wizard-tools:** share wizard_ask sensitive-field guidance across harnesses ([#1135](https://github.com/PostHog/wizard/issues/1135)) ([f190954](https://github.com/PostHog/wizard/commit/f190954df0966087739a14654b05e6415bcad739))

## [2.64.1](https://github.com/PostHog/wizard/compare/v2.64.0...v2.64.1) (2026-08-20)


### Bug Fixes

* request replay vision scopes during signup provisioning ([#1115](https://github.com/PostHog/wizard/issues/1115)) ([74276e8](https://github.com/PostHog/wizard/commit/74276e8916ca2334cce3708d918539fe7d2a54f6))

## [2.64.0](https://github.com/PostHog/wizard/compare/v2.63.0...v2.64.0) (2026-08-19)


### Features

* **replay-vision:** replay-vision command on the orchestrator sequence ([#1101](https://github.com/PostHog/wizard/issues/1101)) ([be6c8bf](https://github.com/PostHog/wizard/commit/be6c8bf7529445701bf46ef0a464de6ae065f0f2))


### Bug Fixes

* **orchestrator:** surface the app host to task prompts for browser links ([#1097](https://github.com/PostHog/wizard/issues/1097)) ([10c9cb7](https://github.com/PostHog/wizard/commit/10c9cb710357441bbd8a330ca9f25b56e725dee2))
* **tui:** let users skip a wizard_ask prompt with Esc ([#1110](https://github.com/PostHog/wizard/issues/1110)) ([0aa92fa](https://github.com/PostHog/wizard/commit/0aa92fa2e1eb6d4bd8b0c39dd488cfade9120f07))

## [2.63.0](https://github.com/PostHog/wizard/compare/v2.62.0...v2.63.0) (2026-08-18)


### Features

* adding deps for runnerSeeded tasks; move dw sources to the end ([#1103](https://github.com/PostHog/wizard/issues/1103)) ([2942041](https://github.com/PostHog/wizard/commit/29420413ceb236a6698c776fae25cea913d79e3c))
* **self-driving:** key step events by step, not by the agent's wording ([#1083](https://github.com/PostHog/wizard/issues/1083)) ([07758d1](https://github.com/PostHog/wizard/commit/07758d1e9b429e5c7905a9eb3a57427420a2c034))
* **warehouse:** hand over a pre-filled link per detected source ([#1087](https://github.com/PostHog/wizard/issues/1087)) ([f6f80d3](https://github.com/PostHog/wizard/commit/f6f80d38578548577013aeff11652c3fb8038ddf))


### Bug Fixes

* avoid EISDIR crash when .env is a directory ([#721](https://github.com/PostHog/wizard/issues/721)) ([e923a33](https://github.com/PostHog/wizard/commit/e923a33f7136830574733133e98bd2dbc99adf73))
* **orchestrator:** give pi agents the reportSection handoff field ([#1086](https://github.com/PostHog/wizard/issues/1086)) ([d232375](https://github.com/PostHog/wizard/commit/d232375b22cba7338fa112f60d798a381000c15f))
* Warn at login when the OAuth grant is narrower than requested ([#1090](https://github.com/PostHog/wizard/issues/1090)) ([30579e6](https://github.com/PostHog/wizard/commit/30579e6c743d2f4fc8aa2212a73b39364e72ba27))
* **wizard-ask:** frame the adjacency cap as a retryable nudge, not a refusal ([#1096](https://github.com/PostHog/wizard/issues/1096)) ([e223c11](https://github.com/PostHog/wizard/commit/e223c1176a83be4a98c0b56afe903d5c1a8fdcea))

## [2.62.0](https://github.com/PostHog/wizard/compare/v2.61.0...v2.62.0) (2026-08-12)


### Features

* **orchestrator:** flag-gate runner-seeded tasks ([#1079](https://github.com/PostHog/wizard/issues/1079)) ([5157b77](https://github.com/PostHog/wizard/commit/5157b779ba4d7894878d93beabd932cf31cdb0d9))

## [2.61.0](https://github.com/PostHog/wizard/compare/v2.60.0...v2.61.0) (2026-08-12)


### Features

* **orchestrator:** optional warehouse task, runner-seeded with per-agent tool grants ([#1077](https://github.com/PostHog/wizard/issues/1077)) ([b248857](https://github.com/PostHog/wizard/commit/b24885798d7cffe3bdfb6a5e46fa1d21e51820e0))
* **self-driving:** fix the onboarding papercuts a customer run surfaced ([#1057](https://github.com/PostHog/wizard/issues/1057)) ([cf768c8](https://github.com/PostHog/wizard/commit/cf768c836340a592ecbbd6263fdc10a46197171c))


### Bug Fixes

* **detection:** make agentic project classification reliable ([#1071](https://github.com/PostHog/wizard/issues/1071)) ([05b2c34](https://github.com/PostHog/wizard/commit/05b2c3402b90273fabb30755888745f726305dfb))
* **mcp:** tell the user when the MCP server or plugin is already installed ([#1075](https://github.com/PostHog/wizard/issues/1075)) ([4b7982a](https://github.com/PostHog/wizard/commit/4b7982a9dbee4c5eaff66517561cffb68aaeca08))
* **tui:** guard Tumblers pin geometry and re-enable Visualizer tab ([#890](https://github.com/PostHog/wizard/issues/890)) ([74edd5f](https://github.com/PostHog/wizard/commit/74edd5f4ae86b41a97541a61cc058b6a53a34730))

## [2.60.0](https://github.com/PostHog/wizard/compare/v2.59.0...v2.60.0) (2026-08-06)


### Features

* **audit:** seed a Live Data sweep into the comprehensive audit ([#1061](https://github.com/PostHog/wizard/issues/1061)) ([00ae80a](https://github.com/PostHog/wizard/commit/00ae80a9898909cdce1ff45964fcaedaa836dd90))
* **self-driving:** Replay Vision scanners step ([#1055](https://github.com/PostHog/wizard/issues/1055)) ([bb61dda](https://github.com/PostHog/wizard/commit/bb61ddae84ca60d78f29398b51bd2d494349b512))

## [2.59.0](https://github.com/PostHog/wizard/compare/v2.58.0...v2.59.0) (2026-08-04)


### Features

* add Flutter framework support ([#942](https://github.com/PostHog/wizard/issues/942)) ([8e5537b](https://github.com/PostHog/wizard/commit/8e5537b8387b5b8ee82cf95b58a9d65eddd706fb))


### Bug Fixes

* **cli:** register the `skill <skill-name>` positional so strict parsing accepts it ([#1027](https://github.com/PostHog/wizard/issues/1027)) ([adf8de3](https://github.com/PostHog/wizard/commit/adf8de39840fa5a22853153cdc889bbe75602208))
* **mcp-analytics:** correct abort copy and match the codemod's actual reason ([#1052](https://github.com/PostHog/wizard/issues/1052)) ([781235f](https://github.com/PostHog/wizard/commit/781235fd82551a1eae636556434c4f0250b97a1c))
* **wizard:** Whack a mole part 10: project-mismatch error accounts for a bogus --project-id ([#1040](https://github.com/PostHog/wizard/issues/1040)) ([fee3778](https://github.com/PostHog/wizard/commit/fee3778f5008b980dd290a91d9801528d6587a27))
* **wizard:** Whack a mole part 2: passive telemetry for leaked transport tokens in pi file writes ([#1017](https://github.com/PostHog/wizard/issues/1017)) ([af69880](https://github.com/PostHog/wizard/commit/af6988072b80a33269fd729cc353dab2d627969a))
* **wizard:** Whack a mole part 9: fail the task when its skill cannot install ([#1039](https://github.com/PostHog/wizard/issues/1039)) ([7985e75](https://github.com/PostHog/wizard/commit/7985e759ac205d37a48fc372e28b2abf8a7bef64))

## [2.58.0](https://github.com/PostHog/wizard/compare/v2.57.0...v2.58.0) (2026-07-31)


### Features

* **task-stream:** publish the setup report as the session handoff doc ([#1045](https://github.com/PostHog/wizard/issues/1045)) ([ce8b70d](https://github.com/PostHog/wizard/commit/ce8b70d30490bf30f45c46389df589a232a3d21d))
* **wizard-tools:** capture a handoff published event ([#1051](https://github.com/PostHog/wizard/issues/1051)) ([8949247](https://github.com/PostHog/wizard/commit/8949247132575c65d14063cbd83b44104d52a550))

## [2.57.0](https://github.com/PostHog/wizard/compare/v2.56.0...v2.57.0) (2026-07-31)


### Features

* **switchboard:** let the harness axis route on the cloud surface ([#1048](https://github.com/PostHog/wizard/issues/1048)) ([492b4ce](https://github.com/PostHog/wizard/commit/492b4ce9a15358049fee6038e317fc8aa989ecda))


### Bug Fixes

* **wizard:** Whack a mole part 5: report per-task instead of the unused binding model on orchestrator runs ([#1019](https://github.com/PostHog/wizard/issues/1019)) ([20e94fb](https://github.com/PostHog/wizard/commit/20e94fb5642e3680f3f42b213cbab85afe28fc10))

## [2.56.0](https://github.com/PostHog/wizard/compare/v2.55.0...v2.56.0) (2026-07-31)


### Features

* automate Rust debug-symbol upload in upload-source-maps ([#938](https://github.com/PostHog/wizard/issues/938)) ([a62ab3c](https://github.com/PostHog/wizard/commit/a62ab3cb2444aaa0f9b899710eae821e0b732e69))
* **source-maps:** automate Go debug-symbol upload ([#1030](https://github.com/PostHog/wizard/issues/1030)) ([e15eb65](https://github.com/PostHog/wizard/commit/e15eb6518a70e17f38fa1df9bcb42f7164654b0e))


### Bug Fixes

* **analytics:** tag session facts so post-auth events carry them ([#1042](https://github.com/PostHog/wizard/issues/1042)) ([7dc977a](https://github.com/PostHog/wizard/commit/7dc977af5dd9a6381efe13402cf7bc7541f3566e))
* **tui:** never page picker lists of 4 or fewer options ([#1041](https://github.com/PostHog/wizard/issues/1041)) ([a3d2008](https://github.com/PostHog/wizard/commit/a3d2008c758977531001c4347bd00b1781275477))

## [2.55.0](https://github.com/PostHog/wizard/compare/v2.54.0...v2.55.0) (2026-07-29)


### Features

* automate React Native source-map upload ([#941](https://github.com/PostHog/wizard/issues/941)) ([2357937](https://github.com/PostHog/wizard/commit/23579379e4279dd614d1730dbeb6fef8976462a6))
* **self-driving:** prioritise codebase-detected tools in the connected-tools ask ([#1022](https://github.com/PostHog/wizard/issues/1022)) ([dd4572a](https://github.com/PostHog/wizard/commit/dd4572a379b555a29e94167ee92ffa5ad503a1a4))
* **self-driving:** reflect the 100 runs/day budget and ten-scout troop ([#1029](https://github.com/PostHog/wizard/issues/1029)) ([b41d80f](https://github.com/PostHog/wizard/commit/b41d80f11f14b292dad9feb7ab7f860232413f2a))


### Bug Fixes

* **cli:** explain how to fix an out-of-date Node.js version ([#1018](https://github.com/PostHog/wizard/issues/1018)) ([5e536a7](https://github.com/PostHog/wizard/commit/5e536a7a0806cdf15eaad079e6b779e87ac87157))
* **provisioning:** stop requiring a /resources field the API no longer sends ([#994](https://github.com/PostHog/wizard/issues/994)) ([05ec027](https://github.com/PostHog/wizard/commit/05ec027a4b2ad83b8d41b32d5d31e79c3421b1dd))
* **source-maps:** write the hand-off report the success screen names ([#1006](https://github.com/PostHog/wizard/issues/1006)) ([ca8fdb2](https://github.com/PostHog/wizard/commit/ca8fdb2e4ef8233eea4f36bac8fbdd9375aaf523))

## [2.54.0](https://github.com/PostHog/wizard/compare/v2.53.0...v2.54.0) (2026-07-28)


### Features

* **auth:** give the browser login 30 minutes instead of 5 ([#1012](https://github.com/PostHog/wizard/issues/1012)) ([9b8a747](https://github.com/PostHog/wizard/commit/9b8a747338b944dbf4ecde70d2d335747f002df5))
* **bash-fence:** allow xcodegen generate ([#1011](https://github.com/PostHog/wizard/issues/1011)) ([e7d4eff](https://github.com/PostHog/wizard/commit/e7d4efffa06c2e6df27d38c2c1d8a92a91d93471))
* **task-stream:** publish pending wizard_ask prompts as pending_input ([#1008](https://github.com/PostHog/wizard/issues/1008)) ([5b51df5](https://github.com/PostHog/wizard/commit/5b51df5c6f8df34b1e69a7382f67214eacb04df6))


### Bug Fixes

* **switchboard:** trace the model to the binding when a flag route is harness-only ([#1009](https://github.com/PostHog/wizard/issues/1009)) ([93ca4d1](https://github.com/PostHog/wizard/commit/93ca4d1a4193a3922bf9c409bd8a25cbdc7be66b))

## [2.53.0](https://github.com/PostHog/wizard/compare/v2.52.1...v2.53.0) (2026-07-28)


### Features

* data-aware MCP tutorial (scout, real-schema quests, demo seeding) ([#600](https://github.com/PostHog/wizard/issues/600)) ([006575b](https://github.com/PostHog/wizard/commit/006575b70edb667b3944bb1f58496daf7ffce615))
* **telemetry:** tag analytics with the task run id and package version ([#991](https://github.com/PostHog/wizard/issues/991)) ([a1bcf57](https://github.com/PostHog/wizard/commit/a1bcf5741a147baf831370dd1184aeba9812d338))


### Bug Fixes

* **commandments:** drop task-list rules where the tools aren't mounted ([#995](https://github.com/PostHog/wizard/issues/995)) ([01b34b6](https://github.com/PostHog/wizard/commit/01b34b6e216d0dbc04c59b939def7e9559a299e5))
* **security:** reference the MCP bearer by env var, not its value ([#1004](https://github.com/PostHog/wizard/issues/1004)) ([10bfb88](https://github.com/PostHog/wizard/commit/10bfb88b89bf226b8a0a705602c13547c1b03328))
* **tui:** scroll long picker lists so they don't overflow the viewport ([#978](https://github.com/PostHog/wizard/issues/978)) ([08a92ac](https://github.com/PostHog/wizard/commit/08a92ac1060fd0afc7a63b50c570212fbad47195))
* **yara:** triage skill installs on every harness ([#997](https://github.com/PostHog/wizard/issues/997)) ([9566310](https://github.com/PostHog/wizard/commit/9566310a9786f9fe99892c9197d4dd2aea245e5d))

## [2.52.1](https://github.com/PostHog/wizard/compare/v2.52.0...v2.52.1) (2026-07-27)


### Bug Fixes

* **pi:** declare @earendil-works/pi-tui so the MCP adapter loads ([#992](https://github.com/PostHog/wizard/issues/992)) ([da39512](https://github.com/PostHog/wizard/commit/da39512bccfb5310d334ca10472b56fa63e66023))

## [2.52.0](https://github.com/PostHog/wizard/compare/v2.51.0...v2.52.0) (2026-07-27)


### Features

* **source-maps:** automate Flutter source-map upload ([#985](https://github.com/PostHog/wizard/issues/985)) ([1a6c19a](https://github.com/PostHog/wizard/commit/1a6c19ade01fec53a79ebaa108d0a20939c6f312))


### Bug Fixes

* **pi:** rebuild the MCP wiring on createMcpAdapter (adapter ~2.15) ([#981](https://github.com/PostHog/wizard/issues/981)) ([070d9da](https://github.com/PostHog/wizard/commit/070d9daf92d97b1cb41b6f87f4c5402e67b3961b))

## [2.51.0](https://github.com/PostHog/wizard/compare/v2.50.0...v2.51.0) (2026-07-24)


### Features

* **Orchestrator:** per-task tool lists, linear-only task-status notes ([#962](https://github.com/PostHog/wizard/issues/962)) ([420298e](https://github.com/PostHog/wizard/commit/420298e1781b2317b6610e330310d2863088ef6f))
* **switchboard:** wizard-orchestrator-override — per-stage model/effort via variant payload ([#971](https://github.com/PostHog/wizard/issues/971)) ([594f642](https://github.com/PostHog/wizard/commit/594f642235986364a81a60465aede3c7c0e2f2dc))


### Bug Fixes

* **detection:** bound every project-tree glob, walk, and read ([#972](https://github.com/PostHog/wizard/issues/972)) ([820e2e5](https://github.com/PostHog/wizard/commit/820e2e5934b85cd858cff003dbfd4b2d50dbf6bc))
* **host:** MCP_URL override wins even under --local-mcp ([#975](https://github.com/PostHog/wizard/issues/975)) ([5038335](https://github.com/PostHog/wizard/commit/5038335ba7d99ebc14729100e46a46099b6836ed))
* **yara:** triage skill-install scans instead of hard-blocking ([#977](https://github.com/PostHog/wizard/issues/977)) ([618d954](https://github.com/PostHog/wizard/commit/618d95426f7ffc9996befd98f8a31e5cfbc20c06))

## [2.50.0](https://github.com/PostHog/wizard/compare/v2.49.0...v2.50.0) (2026-07-23)


### Features

* **self-driving:** reflect the 24 scout runs/day default budget ([#955](https://github.com/PostHog/wizard/issues/955)) ([d2df434](https://github.com/PostHog/wizard/commit/d2df4342d238853175a732f3a4ff982d698637bf))


### Bug Fixes

* **data-warehouse:** stop reporting benign fs errors during source detection ([#957](https://github.com/PostHog/wizard/issues/957)) ([a36ead3](https://github.com/PostHog/wizard/commit/a36ead333c832002769841dd4f702be3add845c4))
* **switchboard:** sequence experiments are local-surface only ([#961](https://github.com/PostHog/wizard/issues/961)) ([b4621a1](https://github.com/PostHog/wizard/commit/b4621a1ace37436989d9faadd1e31381572daf69))

## [2.49.0](https://github.com/PostHog/wizard/compare/v2.48.0...v2.49.0) (2026-07-22)


### Features

* **orchestrator:** every task remarks, the run reports them together ([#952](https://github.com/PostHog/wizard/issues/952)) ([7672609](https://github.com/PostHog/wizard/commit/76726090f59a83d0e621c7e55240bd7b60fe88b3))

## [2.48.0](https://github.com/PostHog/wizard/compare/v2.47.0...v2.48.0) (2026-07-22)


### Features

* **orchestrator:** handoffs carry per-file intent, evidence, and assumptions ([#935](https://github.com/PostHog/wizard/issues/935)) ([e069dba](https://github.com/PostHog/wizard/commit/e069dba4b2db90e598baeac37e417a5fedb7dc95))


### Bug Fixes

* **skills:** kept skills are docs only, not the agent workflow ([#950](https://github.com/PostHog/wizard/issues/950)) ([8314ae0](https://github.com/PostHog/wizard/commit/8314ae04c71736626fe05fadbcd7c688cbf22567))

## [2.47.0](https://github.com/PostHog/wizard/compare/v2.46.0...v2.47.0) (2026-07-22)


### Features

* **ai-observability:** agent-driven AI Observability program ([#922](https://github.com/PostHog/wizard/issues/922)) ([5841096](https://github.com/PostHog/wizard/commit/5841096a9d6af84085ebb73e4a11e72e15df53fb))

## [2.46.0](https://github.com/PostHog/wizard/compare/v2.45.0...v2.46.0) (2026-07-21)


### Features

* automate Android source-map (mapping) upload ([#931](https://github.com/PostHog/wizard/issues/931)) ([b83c23c](https://github.com/PostHog/wizard/commit/b83c23c7dfec8414a068c966ae75ade41328906f))
* **data-warehouse:** expand warehouse-source detection registry ([#930](https://github.com/PostHog/wizard/issues/930)) ([ef41560](https://github.com/PostHog/wizard/commit/ef41560406b82fea69ebce28b1dc8e20b8968ba4))
* **mcp:** OpenCode as a target for wizard installation ([#913](https://github.com/PostHog/wizard/issues/913)) ([27ec6ac](https://github.com/PostHog/wizard/commit/27ec6ac88a3d0eb728196c271bdba379e6263637))
* support iOS source-map uploads ([#871](https://github.com/PostHog/wizard/issues/871)) ([4430ed2](https://github.com/PostHog/wizard/commit/4430ed2920c8157c5714ad5112b4d6358313671d))
* **switchboard:** Self-driving on GPT 5.6 ([#902](https://github.com/PostHog/wizard/issues/902)) ([4a072a2](https://github.com/PostHog/wizard/commit/4a072a2c1662c3524346b4451c52451c213ae350))
* **warehouse:** detect connectable data sources and suggest warehouse setup ([#927](https://github.com/PostHog/wizard/issues/927)) ([e7e651f](https://github.com/PostHog/wizard/commit/e7e651f6dd25f0e476342b18dc971b2c41bd3eea))


### Bug Fixes

* **auth:** read posthog_region from the OAuth token response ([#934](https://github.com/PostHog/wizard/issues/934)) ([ecd4c07](https://github.com/PostHog/wizard/commit/ecd4c07463e1a08950d19e4e53be7a2ac6400893))
* **oauth:** request event definition write scope ([#914](https://github.com/PostHog/wizard/issues/914)) ([1474bc7](https://github.com/PostHog/wizard/commit/1474bc769e53e747f60f993b848c48c4adfa9733))
* **pi:** terminate on critical/block YARA matches only ([#937](https://github.com/PostHog/wizard/issues/937)) ([757a7b2](https://github.com/PostHog/wizard/commit/757a7b2027918301a5320cb5f102ea40a1984717))

## [2.45.0](https://github.com/PostHog/wizard/compare/v2.44.0...v2.45.0) (2026-07-16)


### Features

* add Kotlin Multiplatform (KMP) framework support ([#906](https://github.com/PostHog/wizard/issues/906)) ([983dbe0](https://github.com/PostHog/wizard/commit/983dbe0a6c6da64547d1df80a002762203a68ff3))
* **headless:** agentic monorepo detection behind basic-integration-agentic-detection flag ([#884](https://github.com/PostHog/wizard/issues/884)) ([b153327](https://github.com/PostHog/wizard/commit/b153327f8cfa0287c0b4f3b79a78ba3363414f23))
* **orchestrator:** install step-skills from a per-group bundle ([#911](https://github.com/PostHog/wizard/issues/911)) ([c02199a](https://github.com/PostHog/wizard/commit/c02199ae8eb598c7239efc68936830e928176768))
* **pi:** orchestrator runTask — per-task pi sessions with in-process queue tools ([#853](https://github.com/PostHog/wizard/issues/853)) ([da2706e](https://github.com/PostHog/wizard/commit/da2706e09bfd4e13cffdf8c95553531bb6e56c06))


### Bug Fixes

* **fence:** exact per-manager bash allowlist with agent feedback ([#888](https://github.com/PostHog/wizard/issues/888)) ([#892](https://github.com/PostHog/wizard/issues/892)) ([d9c016d](https://github.com/PostHog/wizard/commit/d9c016dcc2df313f26039a62ea51c8732802097e))
* upload event plans in headless runs ([#891](https://github.com/PostHog/wizard/issues/891)) ([dcaf90f](https://github.com/PostHog/wizard/commit/dcaf90f65a46d9afa83f3339b9ceb34b829ddd9e))

## [2.44.0](https://github.com/PostHog/wizard/compare/v2.43.0...v2.44.0) (2026-07-15)


### Features

* **cli:** honor headless flag in family/native command dispatch ([#893](https://github.com/PostHog/wizard/issues/893)) ([84695ed](https://github.com/PostHog/wizard/commit/84695edef14fb16ce339f602d79a6cc33bf957fd))
* **cli:** scope headless flag to base integration + audit ([#905](https://github.com/PostHog/wizard/issues/905)) ([a99c5f2](https://github.com/PostHog/wizard/commit/a99c5f2e247eeccffd4dd0b510a34f4ed054767c))
* **self-driving:** attribute self-driving sources as created_via=self_driving ([#899](https://github.com/PostHog/wizard/issues/899)) ([7dbd53f](https://github.com/PostHog/wizard/commit/7dbd53f38d1e06a0fa708ab60a8eaf50ddfaeddc))
* **self-driving:** provision an account when no PostHog is found ([#774](https://github.com/PostHog/wizard/issues/774)) ([6483fb0](https://github.com/PostHog/wizard/commit/6483fb0cabc5c031873f7f83c4b34559c72bc551))


### Bug Fixes

* **auth:** copy-link key + narrow-terminal guard on the OAuth screen ([#839](https://github.com/PostHog/wizard/issues/839)) ([139bda8](https://github.com/PostHog/wizard/commit/139bda8d80781136345f216db95e2c11269a5302))

## [2.43.0](https://github.com/PostHog/wizard/compare/v2.42.0...v2.43.0) (2026-07-14)


### Features

* **self-driving:** default to the single connected repo for GitHub Issues ([#878](https://github.com/PostHog/wizard/issues/878)) ([93b5d87](https://github.com/PostHog/wizard/commit/93b5d8734c7f463930b8b3588745017c9601986f))
* **self-driving:** ground custom-scout gap analysis in for-agents context ([#876](https://github.com/PostHog/wizard/issues/876)) ([3ddf98e](https://github.com/PostHog/wizard/commit/3ddf98ecd590c0dfc40f8b37c44818a79db50606))
* **self-driving:** show PR pricing in the learn deck, tips and outro ([#875](https://github.com/PostHog/wizard/issues/875)) ([bdfff61](https://github.com/PostHog/wizard/commit/bdfff610ce4a8f116f72883d007e86e43bd6eedd))
* surface the notebook link in the integration outro ([#882](https://github.com/PostHog/wizard/issues/882)) ([6c2656d](https://github.com/PostHog/wizard/commit/6c2656daa8aab62ef9cd8d146dacd166bdfebab5))
* **switchboard:** add gpt-5.6 line + gpt-5.5 as pi model options, and a pi anti-reformat guard ([#886](https://github.com/PostHog/wizard/issues/886)) ([75a3438](https://github.com/PostHog/wizard/commit/75a3438b0b6da6096e9755230b416bf94e4bea61))


### Bug Fixes

* **warehouse:** unblock wizard_ask after a timed-out prompt ([#872](https://github.com/PostHog/wizard/issues/872)) ([c4d2f30](https://github.com/PostHog/wizard/commit/c4d2f3043af1caf5d691a1d706bd514000d5d007))

## [2.42.0](https://github.com/PostHog/wizard/compare/v2.41.0...v2.42.0) (2026-07-13)


### Features

* **warehouse:** close warehouse-source telemetry gaps ([#873](https://github.com/PostHog/wizard/issues/873)) ([fdafff8](https://github.com/PostHog/wizard/commit/fdafff85ff5efa5c333f55ece8fee42afe901583))


### Bug Fixes

* **ci:** only advertise CI-capable app categories in the wizard-ci menu ([#867](https://github.com/PostHog/wizard/issues/867)) ([41f5536](https://github.com/PostHog/wizard/commit/41f5536a1cf051628cd5738b76a7fa62198b386b))
* **mcp:** describe MCP features as PostHog areas, not a tool roster ([#861](https://github.com/PostHog/wizard/issues/861)) ([669431c](https://github.com/PostHog/wizard/commit/669431c3aa0b83d0ac50de2f50f5ce360cd9cdba))
* **pi:** emit real values for prompt placeholders (links + templating) ([#868](https://github.com/PostHog/wizard/issues/868)) ([fae04d2](https://github.com/PostHog/wizard/commit/fae04d23a0ee189cc82ed12a8a8831def3f3a8ec))
* sync Node preflight range with package.json engines ([#854](https://github.com/PostHog/wizard/issues/854)) ([569051b](https://github.com/PostHog/wizard/commit/569051b5a7e1dbe313a55a6808f1ed85027f431b))

## [2.41.0](https://github.com/PostHog/wizard/compare/v2.40.0...v2.41.0) (2026-07-10)


### Features

* switch the wizard's MCP connections to CLI mode ([#858](https://github.com/PostHog/wizard/issues/858)) ([9c3a1c1](https://github.com/PostHog/wizard/commit/9c3a1c1c4b16cb32d57d82f53a5e1e7d634572bd))


### Bug Fixes

* **pi:** allow rm of files inside the working directory ([#834](https://github.com/PostHog/wizard/issues/834)) ([7e030af](https://github.com/PostHog/wizard/commit/7e030af5c2c34460575904222c0701d54cf8c42f))

## [2.40.0](https://github.com/PostHog/wizard/compare/v2.39.0...v2.40.0) (2026-07-09)


### Features

* **e2e-harness:** preserve ANSI color in snapshot frames ([#730](https://github.com/PostHog/wizard/issues/730)) ([406b41d](https://github.com/PostHog/wizard/commit/406b41dcdb605b1aae0f5f88dfd692357d246731))


### Bug Fixes

* **agent:** corrected read-before-write prompt, install_skill capture-and-continue ([#816](https://github.com/PostHog/wizard/issues/816)) ([c12cdb4](https://github.com/PostHog/wizard/commit/c12cdb4cb2c71684aaa387dec7ba613893f0b798))
* **detection:** stop generic Node claiming Vite apps and Android claiming Flutter ([#817](https://github.com/PostHog/wizard/issues/817)) ([f76a176](https://github.com/PostHog/wizard/commit/f76a176dffea88a740934c3938d645c152e83aaf))
* pin wizard-internal MCP connections to tools mode ([#851](https://github.com/PostHog/wizard/issues/851)) ([16759b2](https://github.com/PostHog/wizard/commit/16759b23f15bc73d5d3405eb4a85067f51b47c97))

## [2.39.0](https://github.com/PostHog/wizard/compare/v2.38.2...v2.39.0) (2026-07-08)


### Features

* **analytics:** tag every event with run_surface (cloud/local) ([#831](https://github.com/PostHog/wizard/issues/831)) ([e21add5](https://github.com/PostHog/wizard/commit/e21add5852fea8afeb7f2252a9b18845b157b966))
* **self-driving:** learn deck and copy rewrites ([#819](https://github.com/PostHog/wizard/issues/819)) ([2767689](https://github.com/PostHog/wizard/commit/27676890eb6dd5bfac757cdb969bfa08f369df46))


### Bug Fixes

* **deps:** bump @posthog/warlock to 0.2.3 ([#827](https://github.com/PostHog/wizard/issues/827)) ([2c33885](https://github.com/PostHog/wizard/commit/2c33885145c12280674dddea8a399114be8a41e4))
* **pi:** scan through warlock, delete the resurrected legacy scanner ([#804](https://github.com/PostHog/wizard/issues/804)) ([383ac5d](https://github.com/PostHog/wizard/commit/383ac5dc7f63da21d8127b4b96d12c62af7179f2))
* **skills:** retry skill downloads with backoff ([#814](https://github.com/PostHog/wizard/issues/814)) ([dd943f7](https://github.com/PostHog/wizard/commit/dd943f724e306062f9f65d8ef9ac3cc6488482a7))
* **switchboard:** disable the pi-harness flag on the headless (cloud) path ([#832](https://github.com/PostHog/wizard/issues/832)) ([f28f3f0](https://github.com/PostHog/wizard/commit/f28f3f01f235dbd88276cf37affcc8d75a4b4293))
* **switchboard:** gate the pi harness flag to posthog-integration only ([#824](https://github.com/PostHog/wizard/issues/824)) ([eb5c61e](https://github.com/PostHog/wizard/commit/eb5c61e5bb569a3e46d9510bcf659091da56bb8b))
* **yara:** repeat-block escalation + scan only edit replacement text (stacked on [#804](https://github.com/PostHog/wizard/issues/804)) ([#820](https://github.com/PostHog/wizard/issues/820)) ([2b589ad](https://github.com/PostHog/wizard/commit/2b589ad01bfe5150ffabc68d0644a472261260a1))

## [2.38.2](https://github.com/PostHog/wizard/compare/v2.38.1...v2.38.2) (2026-07-07)


### Bug Fixes

* **self-driving:** detect existing native PostHog installs, offer continue-with-existing ([#803](https://github.com/PostHog/wizard/issues/803)) ([dbe9893](https://github.com/PostHog/wizard/commit/dbe989388aa1b3315f0d70faf05c2626d096b4d5))

## [2.38.1](https://github.com/PostHog/wizard/compare/v2.38.0...v2.38.1) (2026-07-06)


### Bug Fixes

* **agent:** remark dropped when the model echoes the ask ([#806](https://github.com/PostHog/wizard/issues/806)) ([c7db44e](https://github.com/PostHog/wizard/commit/c7db44e4d80eb54e929a694415c750b92c36d5c1))
* **skills:** survive missing unzip and missing temp dir on Windows ([#807](https://github.com/PostHog/wizard/issues/807)) ([2595fc0](https://github.com/PostHog/wizard/commit/2595fc02fb453b592b20a572871957e27c4dc404))

## [2.38.0](https://github.com/PostHog/wizard/compare/v2.37.0...v2.38.0) (2026-07-06)


### Features

* **oauth:** explain OAuth failures with per-code remediation ([#801](https://github.com/PostHog/wizard/issues/801)) ([0434348](https://github.com/PostHog/wizard/commit/0434348d42a33650dbe5cce02097837d086f8581))
* **pi:** real PostHog MCP dashboard, env lockdown, perf parity ([#701](https://github.com/PostHog/wizard/issues/701)) ([9730dfd](https://github.com/PostHog/wizard/commit/9730dfd97cb95b3b74b80e0ee6d4b2d723b0d953))
* **pi:** telemetry parity with anthropic + pi/orchestrator clamp middleware ([#793](https://github.com/PostHog/wizard/issues/793)) ([3aafb51](https://github.com/PostHog/wizard/commit/3aafb515f484d2eb8bc109532689032eda31f38f))
* **tui:** Hidden Ctrl+T HUD showing running/final LLM token cost ([#783](https://github.com/PostHog/wizard/issues/783)) ([b7ef4ba](https://github.com/PostHog/wizard/commit/b7ef4ba7930e7ef7e2614d0ade7e5f461fb36b83))


### Bug Fixes

* **pi:** completion guard + [STATUS]-alongside-tool ([#805](https://github.com/PostHog/wizard/issues/805)) ([4fc86b2](https://github.com/PostHog/wizard/commit/4fc86b2a653e0eb142b6c10bcbb7cfcb18de57c6))
* **tui:** disable crashing Visualizer tab ([#787](https://github.com/PostHog/wizard/issues/787)) ([18bd38e](https://github.com/PostHog/wizard/commit/18bd38eb5a4c09660060256938c1c9b85b5ad4ad))

## [2.37.0](https://github.com/PostHog/wizard/compare/v2.36.0...v2.37.0) (2026-07-01)


### Features

* Allow enabling products from Wizard ([#776](https://github.com/PostHog/wizard/issues/776)) ([198741f](https://github.com/PostHog/wizard/commit/198741ff1c529ce7f53ff8e90ac7c303ba69abd5))


### Bug Fixes

* **warehouse:** don't count cancelled wizard_ask against the per-run cap ([#770](https://github.com/PostHog/wizard/issues/770)) ([9f4b717](https://github.com/PostHog/wizard/commit/9f4b717f8b5f5f6099a5cde2ba0030f92f0016ef))

## [2.36.0](https://github.com/PostHog/wizard/compare/v2.35.0...v2.36.0) (2026-06-30)


### Features

* **self-driving:** integrate first when the project has no PostHog ([#760](https://github.com/PostHog/wizard/issues/760)) ([3049d9c](https://github.com/PostHog/wizard/commit/3049d9c9e0e6e244c14b831181cdce012365fd60))


### Bug Fixes

* Don't stop analytics after integration run inside self-driving ([#771](https://github.com/PostHog/wizard/issues/771)) ([a7fe755](https://github.com/PostHog/wizard/commit/a7fe755d5e793899a54ca62f0e17dda9967908e7))

## [2.35.0](https://github.com/PostHog/wizard/compare/v2.34.0...v2.35.0) (2026-06-30)


### Features

* **auth:** add --base-url to point the wizard at a custom PostHog stack ([#746](https://github.com/PostHog/wizard/issues/746)) ([80b6967](https://github.com/PostHog/wizard/commit/80b69675d1c89d406e094209f97f50065ded10a4))
* **warlock:** explicit security scanner abort copy ([#751](https://github.com/PostHog/wizard/issues/751)) ([a4c6fd1](https://github.com/PostHog/wizard/commit/a4c6fd103a48eb69a1e87cfebeb6ee378f497986))


### Bug Fixes

* **setup:** honor the provided region in CI instead of probing [@me](https://github.com/me) ([#763](https://github.com/PostHog/wizard/issues/763)) ([f9215b3](https://github.com/PostHog/wizard/commit/f9215b37e4956ea83dbf0c94008432c3bf79f845))

## [2.34.0](https://github.com/PostHog/wizard/compare/v2.33.0...v2.34.0) (2026-06-29)


### Features

* **oauth:** honor --project-id on the OAuth login path ([#743](https://github.com/PostHog/wizard/issues/743)) ([48d8362](https://github.com/PostHog/wizard/commit/48d836225aa4ec3e2e565438b467cd078a25cda8))


### Bug Fixes

* **agent:** isolate the agent SDK to PostHog gateway credentials ([#744](https://github.com/PostHog/wizard/issues/744)) ([7848ed0](https://github.com/PostHog/wizard/commit/7848ed05e759f671021f7fc43a3cb6459bd40436))
* **self-driving:** github auth screen ([#741](https://github.com/PostHog/wizard/issues/741)) ([41076b1](https://github.com/PostHog/wizard/commit/41076b157916a338c2b2cfa4319f02a6392e4b3b))

## [2.33.0](https://github.com/PostHog/wizard/compare/v2.32.0...v2.33.0) (2026-06-26)


### Features

* add experimental headless mode for published, non-interactive runs ([#732](https://github.com/PostHog/wizard/issues/732)) ([6a4a48d](https://github.com/PostHog/wizard/commit/6a4a48dc737e5cd1c71a21d1d3f8ae50a9437e39))
* **self-driving:** Simplify step 1 of self-driving Wizard, as we don't need to check FFs anymore ([#739](https://github.com/PostHog/wizard/issues/739)) ([48e4516](https://github.com/PostHog/wizard/commit/48e45168600d9ff4979a62fa21fbc7073a09db54))
* stream wizard run state to PostHog in headless mode ([#734](https://github.com/PostHog/wizard/issues/734)) ([69caa2a](https://github.com/PostHog/wizard/commit/69caa2a02d5d644b84b5977b06dab0718720d8c2))

## [2.32.0](https://github.com/PostHog/wizard/compare/v2.31.0...v2.32.0) (2026-06-25)


### Features

* **commands:** add flat `mcp-analytics` command ([#731](https://github.com/PostHog/wizard/issues/731)) ([de3f487](https://github.com/PostHog/wizard/commit/de3f48729824f6dbf3cf2fc939862b3ce8c2fb77))

## [2.31.0](https://github.com/PostHog/wizard/compare/v2.30.0...v2.31.0) (2026-06-25)


### Features

* **e2e-harness:** drive and snapshot the real wizard TUI ([#702](https://github.com/PostHog/wizard/issues/702)) ([bd875c3](https://github.com/PostHog/wizard/commit/bd875c36b1e1fe1823d0a3a94fa979948a87b34f))
* tag LLM gateway traces with build type ([#727](https://github.com/PostHog/wizard/issues/727)) ([f97c53f](https://github.com/PostHog/wizard/commit/f97c53f9fc23a873df53678d2a7fb42d779c5c47))
* tag LLM gateway traces with program_id and run identifiers ([#726](https://github.com/PostHog/wizard/issues/726)) ([fcdf70f](https://github.com/PostHog/wizard/commit/fcdf70faa9c390540664c895b28cf9654b65fd5d))

## [2.30.0](https://github.com/PostHog/wizard/compare/v2.29.0...v2.30.0) (2026-06-23)


### Features

* Track steps progression for Wizard. ([#718](https://github.com/PostHog/wizard/issues/718)) ([896f190](https://github.com/PostHog/wizard/commit/896f190d6ddc73f2c7d5381f53f01bc001698116))

## [2.29.0](https://github.com/PostHog/wizard/compare/v2.28.1...v2.29.0) (2026-06-23)


### Features

* agentic detection for source-map upload flow ([#689](https://github.com/PostHog/wizard/issues/689)) ([940bf67](https://github.com/PostHog/wizard/commit/940bf6791e80b54eb4964baa41b88f0e6742ca9e))
* detect more data warehouse sources in onboarding ([#711](https://github.com/PostHog/wizard/issues/711)) ([b206169](https://github.com/PostHog/wizard/commit/b20616915158813f41ee7c9f0c0abc15386ea532))


### Bug Fixes

* **analytics:** tag every event with program_id ([#714](https://github.com/PostHog/wizard/issues/714)) ([4db5a0f](https://github.com/PostHog/wizard/commit/4db5a0f7aa84a4daa86e70789f592adc6c5563d3))
* **self-driving:** Rename "canonical" scouts to "built-in" in self-driving prompt ([#717](https://github.com/PostHog/wizard/issues/717)) ([e99450e](https://github.com/PostHog/wizard/commit/e99450e82951f1a5237f7fd75e9ebe9d981152e8))

## [2.28.1](https://github.com/PostHog/wizard/compare/v2.28.0...v2.28.1) (2026-06-23)


### Bug Fixes

* **self-driving:** Differentiate the source vs scout tips, rename "fleet" to "troop" ([#712](https://github.com/PostHog/wizard/issues/712)) ([edacabc](https://github.com/PostHog/wizard/commit/edacabc57660f1f4944a0c1cecdfa52f5f88986a))

## [2.28.0](https://github.com/PostHog/wizard/compare/v2.27.0...v2.28.0) (2026-06-23)


### Features

* **signals:** Add limits on scouts. ([#707](https://github.com/PostHog/wizard/issues/707)) ([06307d9](https://github.com/PostHog/wizard/commit/06307d9b03018a73f5716adf056eef592804eb60))

## [2.27.0](https://github.com/PostHog/wizard/compare/v2.26.0...v2.27.0) (2026-06-22)


### Features

* detect and connect data warehouse sources ([#488](https://github.com/PostHog/wizard/issues/488)) ([4528780](https://github.com/PostHog/wizard/commit/452878016f8dc5bdca7a7be3d55946a0dfa03006))


### Bug Fixes

* Update readme ([#705](https://github.com/PostHog/wizard/issues/705)) ([cc58dda](https://github.com/PostHog/wizard/commit/cc58ddaf63566adcbc8dad1212d1c925378e36d6))

## [2.26.0](https://github.com/PostHog/wizard/compare/v2.25.0...v2.26.0) (2026-06-22)


### Features

* **self-driving:** Add the `self-driving` program to set up PostHog Self-driving ([#642](https://github.com/PostHog/wizard/issues/642)) ([b834e5d](https://github.com/PostHog/wizard/commit/b834e5d7fe2b964cc8d372b9ce32dd3a1bdba9d2))
* **tui:** multi-select confirm button + space/enter to toggle ([#507](https://github.com/PostHog/wizard/issues/507)) ([8395fb1](https://github.com/PostHog/wizard/commit/8395fb1cc3ff3fbfda7f5293d2a6350800735fbf))
* WizardAmp ([#514](https://github.com/PostHog/wizard/issues/514)) ([5c51b33](https://github.com/PostHog/wizard/commit/5c51b333369d471838e7d1799c6af86e0c932a37))

## [2.25.0](https://github.com/PostHog/wizard/compare/v2.24.1...v2.25.0) (2026-06-18)


### Features

* **cli:** add `wizard cli add` to install agent steering instructions ([#646](https://github.com/PostHog/wizard/issues/646)) ([9819d67](https://github.com/PostHog/wizard/commit/9819d6712c467546b96d5f0cde2f4ad57c692600))
* **orchestrator:** experimental task-queue orchestrator (behind wizard-orchestrator flag) ([#606](https://github.com/PostHog/wizard/issues/606)) ([b4deb24](https://github.com/PostHog/wizard/commit/b4deb24fc64f88072d3685957adf640c9a14364d))


### Bug Fixes

* **cli:** install PostHog CLI before steering ([#687](https://github.com/PostHog/wizard/issues/687)) ([703341a](https://github.com/PostHog/wizard/commit/703341a6a96deaab3220ec8340840e0fb5d49371))

## [2.24.1](https://github.com/PostHog/wizard/compare/v2.24.0...v2.24.1) (2026-06-17)


### Bug Fixes

* separate login and slackconnect screen ([#681](https://github.com/PostHog/wizard/issues/681)) ([5fd0de6](https://github.com/PostHog/wizard/commit/5fd0de69dc92a39285727537f7dc435d4753797a))

## [2.24.0](https://github.com/PostHog/wizard/compare/v2.23.0...v2.24.0) (2026-06-17)


### Features

* **cli:** overhaul cli ([#617](https://github.com/PostHog/wizard/issues/617)) ([413f88e](https://github.com/PostHog/wizard/commit/413f88e33ae1d57c463aa6a11809c234b6b40697))

## [2.23.0](https://github.com/PostHog/wizard/compare/v2.22.1...v2.23.0) (2026-06-16)


### Features

* **analytics:** add run_id to every event and $session_id after login ([#661](https://github.com/PostHog/wizard/issues/661)) ([001925f](https://github.com/PostHog/wizard/commit/001925ff017e5acd431bcc8d2d05c9ac039f9aa3))
* **analytics:** instrument privacy panel, intro menu, and settings-conflict screens ([#666](https://github.com/PostHog/wizard/issues/666)) ([f0decaf](https://github.com/PostHog/wizard/commit/f0decaf23d4a971efd5a78ee7cbeead96ae22872))


### Bug Fixes

* point Slack setup at new /integrations/slack landing page ([#676](https://github.com/PostHog/wizard/issues/676)) ([0b3738c](https://github.com/PostHog/wizard/commit/0b3738c9707e752380a45dc4ada566b7947b8c1e))

## [2.22.1](https://github.com/PostHog/wizard/compare/v2.22.0...v2.22.1) (2026-06-16)


### Bug Fixes

* **agent:** don't fail a successful run on a post-completion socket close ([#662](https://github.com/PostHog/wizard/issues/662)) ([ae606f1](https://github.com/PostHog/wizard/commit/ae606f1cb073f5e255637550a4bafcc16d68b959))
* health-check-retry ([#671](https://github.com/PostHog/wizard/issues/671)) ([cbb64b1](https://github.com/PostHog/wizard/commit/cbb64b1004f6fba600a81008c666f87d70d2c752))

## [2.22.0](https://github.com/PostHog/wizard/compare/v2.21.0...v2.22.0) (2026-06-15)


### Features

* **privacy:** consolidate disclosure into Privacy & data usage panel ([#644](https://github.com/PostHog/wizard/issues/644)) ([d5273d4](https://github.com/PostHog/wizard/commit/d5273d4b464e5be19577574565de99f459fe236f))
* **privacy:** gate runs on AI opt in org setting ([#645](https://github.com/PostHog/wizard/issues/645)) ([6cbf743](https://github.com/PostHog/wizard/commit/6cbf7430685a89def019ca965fbbd06178158e9e))
* refresh Slack app copy and update /slack URL ([#659](https://github.com/PostHog/wizard/issues/659)) ([ddeb64a](https://github.com/PostHog/wizard/commit/ddeb64affce02cf285113b4472d8c3424b6bc24b))
* **slack:** relabel Skip to Skip / Continue on the connect screen ([#660](https://github.com/PostHog/wizard/issues/660)) ([9979a32](https://github.com/PostHog/wizard/commit/9979a32ad89f0159aae64550092a88e29302d9ee))
* surface a coding-agent handoff prompt on wizard exit ([#595](https://github.com/PostHog/wizard/issues/595)) ([9762ff3](https://github.com/PostHog/wizard/commit/9762ff3684040b9b361d110b9af9bb0210e52ca2))
* upload source maps CI support ([#651](https://github.com/PostHog/wizard/issues/651)) ([84b7aad](https://github.com/PostHog/wizard/commit/84b7aad5082db4db32818427fa54e489cda9ad89))
* utm-tag and track outbound links, fix event attribution ([#653](https://github.com/PostHog/wizard/issues/653)) ([d927119](https://github.com/PostHog/wizard/commit/d92711914445d67f3be1e2cb332c36c5119011c7))
* wizard slack command ([#654](https://github.com/PostHog/wizard/issues/654)) ([0790389](https://github.com/PostHog/wizard/commit/0790389fbeb9791eaa1b74564dbdde4fadaae94e))


### Bug Fixes

* **oauth:** time out the login flow at 5 minutes and prompt re-run ([#658](https://github.com/PostHog/wizard/issues/658)) ([e0f35da](https://github.com/PostHog/wizard/commit/e0f35da41ef2744999a1ffcc7416a02dc6391128))
* privacy panel for upload-source-maps ([#663](https://github.com/PostHog/wizard/issues/663)) ([a81910c](https://github.com/PostHog/wizard/commit/a81910c2ba3364a429caf4e8bab945dd943ab2d9))

## [2.21.0](https://github.com/PostHog/wizard/compare/v2.20.0...v2.21.0) (2026-06-12)


### Features

* detect existing Slack connection at the end of a wizard run ([#649](https://github.com/PostHog/wizard/issues/649)) ([06bbf79](https://github.com/PostHog/wizard/commit/06bbf794f1cffe1ccea77988a04344b56d65641c))

## [2.20.0](https://github.com/PostHog/wizard/compare/v2.19.0...v2.20.0) (2026-06-12)


### Features

* **agent:** detect all gateway-auth overrides and make the 401 actionable ([#615](https://github.com/PostHog/wizard/issues/615)) ([51e54b8](https://github.com/PostHog/wizard/commit/51e54b8a1c999389f02ae612818c8cb52056d9c2))
* Slack connect follow-ups from [#640](https://github.com/PostHog/wizard/issues/640) review ([#648](https://github.com/PostHog/wizard/issues/648)) ([f5a6f72](https://github.com/PostHog/wizard/commit/f5a6f72d128e772cbbca148a2e5e652b047920f0))
* surface the PostHog Slack app in the MCP tutorial ([#640](https://github.com/PostHog/wizard/issues/640)) ([e9257b8](https://github.com/PostHog/wizard/commit/e9257b88108d4bead72ff2371828a73c99986e6f))


### Bug Fixes

* **agent:** make .claude/settings backup/restore resilient ([#614](https://github.com/PostHog/wizard/issues/614)) ([9c8d27a](https://github.com/PostHog/wizard/commit/9c8d27a09bc8edfb2df76c9ce34b4f1d12dccf84))

## [2.19.0](https://github.com/PostHog/wizard/compare/v2.18.0...v2.19.0) (2026-06-11)


### Features

* **mcp:** granular feature selection with plugin/MCP decoupling ([#442](https://github.com/PostHog/wizard/issues/442)) ([6acf3ee](https://github.com/PostHog/wizard/commit/6acf3ee449f5b7de180b3100cc94fcb14823db7a))


### Bug Fixes

* **wizard:** Fix wizard workbench runs against local MCP/repo ([#641](https://github.com/PostHog/wizard/issues/641)) ([96e4621](https://github.com/PostHog/wizard/commit/96e4621f4d3e63331316824d30b75fce91f7ad35))

## [2.18.0](https://github.com/PostHog/wizard/compare/v2.17.0...v2.18.0) (2026-06-10)


### Features

* Add Web analytics doctor ([#506](https://github.com/PostHog/wizard/issues/506)) ([025ab55](https://github.com/PostHog/wizard/commit/025ab5503b1c7b562fa066a650fbef189506c9d3))
* attach PostHog groups to wizard analytics events ([#591](https://github.com/PostHog/wizard/issues/591)) ([752c747](https://github.com/PostHog/wizard/commit/752c747bfd7558376a30c77fc5af169361b475b8))
* **cli:** replace --skill flag with skill command ([#618](https://github.com/PostHog/wizard/issues/618)) ([424bd51](https://github.com/PostHog/wizard/commit/424bd519bb43a4c7a524df18bdf5ad539c2c8d2d))


### Bug Fixes

* Bound the two uncapped in-memory buffers in the agent run ([#516](https://github.com/PostHog/wizard/issues/516)) ([4f59877](https://github.com/PostHog/wizard/commit/4f59877ac0a3de8d79020e872dda4f7633cb0b47))
* ff scopes for agent skill program ([#604](https://github.com/PostHog/wizard/issues/604)) ([7f0ee00](https://github.com/PostHog/wizard/commit/7f0ee00562835ca63a8f41105d17b057e7c22fb0))
* upload source maps command ([#630](https://github.com/PostHog/wizard/issues/630)) ([23714b3](https://github.com/PostHog/wizard/commit/23714b309d272477e505b0ca6dcb09b2b6f4dd0d))

## [2.17.0](https://github.com/PostHog/wizard/compare/v2.16.1...v2.17.0) (2026-06-05)


### Features

* **mcp:** add Claude Desktop/Web to mcp add ([#517](https://github.com/PostHog/wizard/issues/517)) ([501e55a](https://github.com/PostHog/wizard/commit/501e55a0150fee7a926e91044378cd952a359fd4))
* role-aware MCP tutorial with dialogue follow-ups and goodbye ([#508](https://github.com/PostHog/wizard/issues/508)) ([0c84e2f](https://github.com/PostHog/wizard/commit/0c84e2f4d21e8372697cce54b454998a0bd2f554))

## [2.16.1](https://github.com/PostHog/wizard/compare/v2.16.0...v2.16.1) (2026-06-05)


### Bug Fixes

* make seeded audit ledger customizable ([#512](https://github.com/PostHog/wizard/issues/512)) ([2419aa1](https://github.com/PostHog/wizard/commit/2419aa114dcd78f9f6cfc3c8599c318606e83d6f))
* Make the source map deck look less like a real error ([#504](https://github.com/PostHog/wizard/issues/504)) ([5b92daa](https://github.com/PostHog/wizard/commit/5b92daa9368a5c0ff29378976b54258c9743a31a))
* **tui:** keep keyboard hints bar always visible ([#511](https://github.com/PostHog/wizard/issues/511)) ([8711f02](https://github.com/PostHog/wizard/commit/8711f022e00a0cc71a8e7df1f8531449b6b6860e))

## [2.16.0](https://github.com/PostHog/wizard/compare/v2.15.0...v2.16.0) (2026-06-03)


### Features

* Rebuild the MCP install + create role-tailored prompts screen ([#500](https://github.com/PostHog/wizard/issues/500)) ([06ba620](https://github.com/PostHog/wizard/commit/06ba6204b89a3315f9d46a217f8abac2b0c2b00c))

## [2.15.0](https://github.com/PostHog/wizard/compare/v2.14.3...v2.15.0) (2026-06-03)


### Features

* add wizard state push ([#463](https://github.com/PostHog/wizard/issues/463)) ([323a84f](https://github.com/PostHog/wizard/commit/323a84feb9f3bbcd4be9a990b26722ff001d1f42))
* disable --ci in published builds ([#499](https://github.com/PostHog/wizard/issues/499)) ([c34b712](https://github.com/PostHog/wizard/commit/c34b712c3f687f3dfe74d280e3725f0a490dea97))
* enrich oauth login failure telemetry for diagnosis ([#501](https://github.com/PostHog/wizard/issues/501)) ([e70f51b](https://github.com/PostHog/wizard/commit/e70f51b549dee4e5f9fbc487f5667e8a3500d178))
* error tracking source maps ([#475](https://github.com/PostHog/wizard/issues/475)) ([c25b7b8](https://github.com/PostHog/wizard/commit/c25b7b84276c524e2dc5c39ff7b6e211e795fcb9))
* manual OAuth code paste ([#496](https://github.com/PostHog/wizard/issues/496)) ([0e43025](https://github.com/PostHog/wizard/commit/0e43025b0a8f893669ae63ba9a4aab99d53c2eba))


### Bug Fixes

* drop ungrantable `introspection` scope from OAuth authorize URL ([#443](https://github.com/PostHog/wizard/issues/443)) ([69ed45b](https://github.com/PostHog/wizard/commit/69ed45b8fa4bcfb62528fee2900357bcd02b1e95))
* responsive bug that hijacked the authorize url ([#497](https://github.com/PostHog/wizard/issues/497)) ([cdf17a4](https://github.com/PostHog/wizard/commit/cdf17a41a270fbf165a8c1b4d7f1b7d7568ee4ec))

## [2.14.3](https://github.com/PostHog/wizard/compare/v2.14.2...v2.14.3) (2026-06-01)


### Bug Fixes

* sharing health check step with agent-skill program ([#494](https://github.com/PostHog/wizard/issues/494)) ([2b866ad](https://github.com/PostHog/wizard/commit/2b866adb49ef3157ff0d713f5f825ef7c4d03e7e))

## [2.14.2](https://github.com/PostHog/wizard/compare/v2.14.1...v2.14.2) (2026-05-26)


### Bug Fixes

* make refresh token optional for impersonated users ([#483](https://github.com/PostHog/wizard/issues/483)) ([48a55c8](https://github.com/PostHog/wizard/commit/48a55c87adc04e7192670f57dd0142f32df12450))

## [2.14.1](https://github.com/PostHog/wizard/compare/v2.14.0...v2.14.1) (2026-05-26)


### Bug Fixes

* remove shrinkwrap ([#481](https://github.com/PostHog/wizard/issues/481)) ([35f6aea](https://github.com/PostHog/wizard/commit/35f6aea78d605e419ca7715ac44fb25093cf4302))

## [2.14.0](https://github.com/PostHog/wizard/compare/v2.13.1...v2.14.0) (2026-05-26)


### Features

* Events audit ([#449](https://github.com/PostHog/wizard/issues/449)) ([6783b52](https://github.com/PostHog/wizard/commit/6783b52b08f38a3af2534cedba8db089b4531ec8))
* migration agent ([#474](https://github.com/PostHog/wizard/issues/474)) ([7a7dba4](https://github.com/PostHog/wizard/commit/7a7dba4ab6def678003bee5dc74d163984c4b8d4))
* User input overlay ([#459](https://github.com/PostHog/wizard/issues/459)) ([b050c5b](https://github.com/PostHog/wizard/commit/b050c5bbf626cad2aaa40173c56beabdaf9e6360))


### Bug Fixes

* improve CI mode 401 error UX ([#432](https://github.com/PostHog/wizard/issues/432)) ([5fb5790](https://github.com/PostHog/wizard/commit/5fb579077a7fa7bd7688dc90319773aa8a8cc101))
* release ([#480](https://github.com/PostHog/wizard/issues/480)) ([771ffe0](https://github.com/PostHog/wizard/commit/771ffe083ff2c6da11120b847bb5fd06cf27124c))
* smoke test directory ([#473](https://github.com/PostHog/wizard/issues/473)) ([984f1dc](https://github.com/PostHog/wizard/commit/984f1dc092ebb129823065684de3c8d9196fc3a9))
* task queue ([#471](https://github.com/PostHog/wizard/issues/471)) ([5c4622c](https://github.com/PostHog/wizard/commit/5c4622cffdacb4c51e41fa6c7c0929f55d2c80d6))

## [2.13.1](https://github.com/PostHog/wizard/compare/v2.13.0...v2.13.1) (2026-05-14)


### Bug Fixes

* bedrock fallback ([#454](https://github.com/PostHog/wizard/issues/454)) ([66ba2df](https://github.com/PostHog/wizard/commit/66ba2df3b972f0fb416f4092b5b3fa1ae589849b))

## [2.13.0](https://github.com/PostHog/wizard/compare/v2.12.0...v2.13.0) (2026-05-14)


### Features

* add audit-3000 wizard command ([#452](https://github.com/PostHog/wizard/issues/452)) ([8e434f4](https://github.com/PostHog/wizard/commit/8e434f40111ad8347e753b335b379c065501d60b))

## [2.12.0](https://github.com/PostHog/wizard/compare/v2.11.0...v2.12.0) (2026-05-07)


### Features

* Audit ([#425](https://github.com/PostHog/wizard/issues/425)) ([bbd07f9](https://github.com/PostHog/wizard/commit/bbd07f9864e5ea701af4d08f63fce42164185ba6))
* enable AWS Bedrock fallback for wizard agent requests ([#439](https://github.com/PostHog/wizard/issues/439)) ([cbf6b04](https://github.com/PostHog/wizard/commit/cbf6b049666b49784e131ee2ceb595c58cfc4cee))
* headless provision subcommand + --ci --signup for agents ([#415](https://github.com/PostHog/wizard/issues/415)) ([7afca9f](https://github.com/PostHog/wizard/commit/7afca9f40a62b9dc2e3f6d2aac08d3c2963f7a9b))
* open PostHog dashboard after signup ([#398](https://github.com/PostHog/wizard/issues/398)) ([b9a1888](https://github.com/PostHog/wizard/commit/b9a188860ffb310162b183b6dbc3aef2f6429281))


### Bug Fixes

* request llm_gateway:read scope during signup provisioning ([#435](https://github.com/PostHog/wizard/issues/435)) ([4a2d511](https://github.com/PostHog/wizard/commit/4a2d5115e343df79f5c067d16abea0db892f8864))
* skip non-essential health checks for signup and show clear errors on outages ([#413](https://github.com/PostHog/wizard/issues/413)) ([44bac37](https://github.com/PostHog/wizard/commit/44bac37bde1ea0e80e79bbc0a7833d62fd8d73ca))

## [2.11.0](https://github.com/PostHog/wizard/compare/v2.10.4...v2.11.0) (2026-04-30)


### Features

* Add health checks to wizard ([#422](https://github.com/PostHog/wizard/issues/422)) ([55765b7](https://github.com/PostHog/wizard/commit/55765b72e47db07ca6990d1e4aa7ea3b453ef9b1))
* detect LLM usage in Python ([#424](https://github.com/PostHog/wizard/issues/424)) ([38cdfc4](https://github.com/PostHog/wizard/commit/38cdfc42f3a563cf2bcda84eb9f7f4166eab0374))
* messages to the heavens ([#410](https://github.com/PostHog/wizard/issues/410)) ([fe1114a](https://github.com/PostHog/wizard/commit/fe1114a2f6f98add453c73934ff2e2503ea23d4c))


### Bug Fixes

* **mcp:** drop /sse transport, always install /mcp ([#429](https://github.com/PostHog/wizard/issues/429)) ([4fcbf8a](https://github.com/PostHog/wizard/commit/4fcbf8a4933bab5a4cf7068ad3e0a43e5adb650d))
* prevent intro screen squish ([#423](https://github.com/PostHog/wizard/issues/423)) ([8008343](https://github.com/PostHog/wizard/commit/80083438b17244862bc74c22342b3fc95c28fbde))

## [2.10.4](https://github.com/PostHog/wizard/compare/v2.10.3...v2.10.4) (2026-04-24)


### Bug Fixes

* outro/exit clash ([#420](https://github.com/PostHog/wizard/issues/420)) ([17b2c82](https://github.com/PostHog/wizard/commit/17b2c8275a9c68bf6addd535b2f2841cade3e6a3))

## [2.10.3](https://github.com/PostHog/wizard/compare/v2.10.2...v2.10.3) (2026-04-23)


### Bug Fixes

* pass email and region from CLI to session ([#418](https://github.com/PostHog/wizard/issues/418)) ([268c26f](https://github.com/PostHog/wizard/commit/268c26fbdb38528bf3f880497abf4a44e575a8e3))

## [2.10.2](https://github.com/PostHog/wizard/compare/v2.10.1...v2.10.2) (2026-04-23)


### Bug Fixes

* add --email CLI flag for signup provisioning ([#414](https://github.com/PostHog/wizard/issues/414)) ([e324fbe](https://github.com/PostHog/wizard/commit/e324fbe199e01135241c16cb76c85ce014fecca9))

## [2.10.1](https://github.com/PostHog/wizard/compare/v2.10.0...v2.10.1) (2026-04-23)


### Bug Fixes

* pass email and region to provisioning signup flow ([#403](https://github.com/PostHog/wizard/issues/403)) ([2f75cee](https://github.com/PostHog/wizard/commit/2f75cee1ba80bae07ae3795edc1c3087919264ca))
* Remove hacky desktop connection, stand alone mcp install ([#408](https://github.com/PostHog/wizard/issues/408)) ([176b496](https://github.com/PostHog/wizard/commit/176b496e9860bebc28953638085e137738ba2362))

## [2.10.0](https://github.com/PostHog/wizard/compare/v2.9.1...v2.10.0) (2026-04-22)


### Features

* hints for keys ([#404](https://github.com/PostHog/wizard/issues/404)) ([52a9968](https://github.com/PostHog/wizard/commit/52a9968eb89107a178b2a475c89f336e2fa807f8))
* pass org and project names to provisioning API ([#384](https://github.com/PostHog/wizard/issues/384)) ([4f4ae09](https://github.com/PostHog/wizard/commit/4f4ae09120b2dd633c427e2f16b06a3e9327493c))
* use alternate buffer ([#407](https://github.com/PostHog/wizard/issues/407)) ([cd3871e](https://github.com/PostHog/wizard/commit/cd3871e2a7245b270edfcf9462cd515743939fa6))


### Bug Fixes

* add urls to open source repos ([#405](https://github.com/PostHog/wizard/issues/405)) ([569de91](https://github.com/PostHog/wizard/commit/569de91c6180234dd20bef99ed24d01e03d58fcc))
* Backup ports ([#400](https://github.com/PostHog/wizard/issues/400)) ([0a94ae4](https://github.com/PostHog/wizard/commit/0a94ae4e3dfac0da8b6bf1350bc27b33aaead183))
* flickering under very specific conditions ([#406](https://github.com/PostHog/wizard/issues/406)) ([84bddae](https://github.com/PostHog/wizard/commit/84bddaeb963534d2dd15e7a934f28fd9d53a9030))
* We use a different status page now ([#409](https://github.com/PostHog/wizard/issues/409)) ([9c3d3b2](https://github.com/PostHog/wizard/commit/9c3d3b2ca99f76f5672ce4565e9c8cfbc92ac5d1))

## [2.9.1](https://github.com/PostHog/wizard/compare/v2.9.0...v2.9.1) (2026-04-16)


### Bug Fixes

* delete skills ([#391](https://github.com/PostHog/wizard/issues/391)) ([1370547](https://github.com/PostHog/wizard/commit/1370547704801e793c43b64f5d1a076cb2cbcd26))
* MCP input for windows + playground ([#395](https://github.com/PostHog/wizard/issues/395)) ([62e4bf5](https://github.com/PostHog/wizard/commit/62e4bf5c844f86b1769b29893d3383e9276d0087))

## [2.9.0](https://github.com/PostHog/wizard/compare/v2.8.0...v2.9.0) (2026-04-15)


### Features

* agent harness can run arbitrary workflows ([#385](https://github.com/PostHog/wizard/issues/385)) ([34aa648](https://github.com/PostHog/wizard/commit/34aa6483510dd0f4428beef41618d0e4b6e24fc6))

## [2.8.0](https://github.com/PostHog/wizard/compare/v2.7.0...v2.8.0) (2026-04-13)


### Features

* add provisioning API signup flow for new users ([#377](https://github.com/PostHog/wizard/issues/377)) ([c101aeb](https://github.com/PostHog/wizard/commit/c101aeb5a091e3824acaf9f93a4e1d4da1e07c8a))

## [2.7.0](https://github.com/PostHog/wizard/compare/v2.6.2...v2.7.0) (2026-04-08)


### Features

* Ask to remove skills if successful ([#371](https://github.com/PostHog/wizard/issues/371)) ([05c97cc](https://github.com/PostHog/wizard/commit/05c97ccc6c248ff283c166670f9b577218821a02))


### Bug Fixes

* Cloudflare detection and context augmentation ([#370](https://github.com/PostHog/wizard/issues/370)) ([e719244](https://github.com/PostHog/wizard/commit/e719244de8a28bfe56caae97bbe3e681cc4c68e5))
* Group MCP Logs under Development Tools ([#374](https://github.com/PostHog/wizard/issues/374)) ([56ba4c7](https://github.com/PostHog/wizard/commit/56ba4c778527fd5f687fdd942344c4cc360b3f4f))
* wire up readApiKeyFromEnv to session builder ([#363](https://github.com/PostHog/wizard/issues/363)) ([752cb2f](https://github.com/PostHog/wizard/commit/752cb2fe552d4749c3b908831b0877176f6a9a93))

## [2.6.2](https://github.com/PostHog/wizard/compare/v2.6.1...v2.6.2) (2026-04-01)


### Bug Fixes

* Also log abort durations ([#364](https://github.com/PostHog/wizard/issues/364)) ([744a510](https://github.com/PostHog/wizard/commit/744a5109a609e677f852caead0d6c77bd401b153))
* prevent GroupedPickerMenu overflow with scrolling and text truncation ([#365](https://github.com/PostHog/wizard/issues/365)) ([cb0c6b9](https://github.com/PostHog/wizard/commit/cb0c6b94bb5553e875859e00e6b2fd0611929bec))

## [2.6.1](https://github.com/PostHog/wizard/compare/v2.6.0...v2.6.1) (2026-03-31)


### Bug Fixes

* Enable tool search ([#361](https://github.com/PostHog/wizard/issues/361)) ([1745905](https://github.com/PostHog/wizard/commit/17459057291b795cbe03842873f26bf54b28e84b))

## [2.6.0](https://github.com/PostHog/wizard/compare/v2.5.0...v2.6.0) (2026-03-31)


### Features

* support API key from .env for MCP server configuration ([#356](https://github.com/PostHog/wizard/issues/356)) ([4cdf4ba](https://github.com/PostHog/wizard/commit/4cdf4babc385da7a02f5e7d8ef363fc33c024987))

## [2.5.0](https://github.com/PostHog/wizard/compare/v2.4.0...v2.5.0) (2026-03-24)


### Features

* **mcp:** Allowing to specify MCP features ([#350](https://github.com/PostHog/wizard/issues/350)) ([5b3499a](https://github.com/PostHog/wizard/commit/5b3499a22288b8d601379b4db8ba563bdc59b8c8))


### Bug Fixes

* Better node engine pins ([#353](https://github.com/PostHog/wizard/issues/353)) ([86e1878](https://github.com/PostHog/wizard/commit/86e18787badf5732b9cac0c5a16c3f283d8850b3))

## [2.4.0](https://github.com/PostHog/wizard/compare/v2.3.0...v2.4.0) (2026-03-18)


### Features

* Add managed settings screen ([#345](https://github.com/PostHog/wizard/issues/345)) ([b0d3615](https://github.com/PostHog/wizard/commit/b0d36153fcfec52be331d4004e7f8691c53fa7ee))


### Bug Fixes

* Also handle API key helper ([#343](https://github.com/PostHog/wizard/issues/343)) ([3e7ebe7](https://github.com/PostHog/wizard/commit/3e7ebe782136086e346a5b1fe0f8cdbe06e2faf8))
* Handle 401s better ([#346](https://github.com/PostHog/wizard/issues/346)) ([c41418a](https://github.com/PostHog/wizard/commit/c41418a1997a65201e825a998879527987a9b2cd))

## [2.3.0](https://github.com/PostHog/wizard/compare/v2.2.0...v2.3.0) (2026-03-16)


### Features

* If outage, show sensible fallbacks ([#340](https://github.com/PostHog/wizard/issues/340)) ([8bcba83](https://github.com/PostHog/wizard/commit/8bcba83197da1ff7d5a39b1a023707eb67013c6d))


### Bug Fixes

* Skills allow underscore ([#342](https://github.com/PostHog/wizard/issues/342)) ([10a291b](https://github.com/PostHog/wizard/commit/10a291be0f1e72a7df6e74730aab7467ea85eaa6))

## [2.2.0](https://github.com/PostHog/wizard/compare/v2.1.0...v2.2.0) (2026-03-13)


### Features

* Full service warnings ([#336](https://github.com/PostHog/wizard/issues/336)) ([c1e02d1](https://github.com/PostHog/wizard/commit/c1e02d10bff586531e6fd37d4d3ff2f4718f9a2c))
* More aggressive sandboxing https://github.com/PostHog/wizard/pull/339

## [2.1.0](https://github.com/PostHog/wizard/compare/v2.0.2...v2.1.0) (2026-03-12)


### Features

* add YARA scanning ([#305](https://github.com/PostHog/wizard/issues/305)) ([6f4fb52](https://github.com/PostHog/wizard/commit/6f4fb52bbf8bbc05854bbf9d26feb01552da29dc))


### Bug Fixes

* unit tests for package.json semver handling ([#334](https://github.com/PostHog/wizard/issues/334)) ([e60235e](https://github.com/PostHog/wizard/commit/e60235e6ce117ca9bb4e1482f06e28a713599eb9))

## [2.0.2](https://github.com/PostHog/wizard/compare/v2.0.1...v2.0.2) (2026-03-11)


### Bug Fixes

* Handle blocked port, reliably present incompatible version UI, and detect the actual version of a framework ([#332](https://github.com/PostHog/wizard/issues/332)) ([f1cf38c](https://github.com/PostHog/wizard/commit/f1cf38c4497daa6b8c8c11c5462d15d5ca7ac41e))

## [2.0.1](https://github.com/PostHog/wizard/compare/v2.0.0...v2.0.1) (2026-03-10)


### Bug Fixes

* versions ([#330](https://github.com/PostHog/wizard/issues/330)) ([fa61742](https://github.com/PostHog/wizard/commit/fa61742fccb7dc9635ab55dac33862eb34dc54ea))

## [2.0.0](https://github.com/PostHog/wizard/compare/v1.36.1...v2.0.0) (2026-03-10)


### ⚠ BREAKING CHANGES

* Text run screen ([#328](https://github.com/PostHog/wizard/issues/328))

### Features

* Handle analytics ([#289](https://github.com/PostHog/wizard/issues/289)) ([7f8dcba](https://github.com/PostHog/wizard/commit/7f8dcbad9f0e7daf7b5cb97461ff82a3c3067b8c))
* Let's make a nice TUI ([#309](https://github.com/PostHog/wizard/issues/309)) ([b6eced6](https://github.com/PostHog/wizard/commit/b6eced684dcf59a52fd0837bfb5370e828d59256))
* Text run screen ([#328](https://github.com/PostHog/wizard/issues/328)) ([777761b](https://github.com/PostHog/wizard/commit/777761b6b88427c69cbba05e0299c80a1adb7123))
* use native HTTP transport for Codex CLI ([#312](https://github.com/PostHog/wizard/issues/312)) ([c6276b4](https://github.com/PostHog/wizard/commit/c6276b42d9d75754d65b3bd64f699dd4ebe6d08f))


### Bug Fixes

* 401 authentication_error on wizard runs. ([#324](https://github.com/PostHog/wizard/issues/324)) ([3dda544](https://github.com/PostHog/wizard/commit/3dda54452a3d6f6a7457efbb4be0bb4e0563e139))
* JS web detection ([#313](https://github.com/PostHog/wizard/issues/313)) ([5c9948a](https://github.com/PostHog/wizard/commit/5c9948abfb2604770d15c7c222688d6e28f3eac0))

## [1.36.1](https://github.com/PostHog/wizard/compare/v1.36.0...v1.36.1) (2026-03-03)


### Bug Fixes

* remove region selection from MCP setup ([#308](https://github.com/PostHog/wizard/issues/308)) ([776a6d9](https://github.com/PostHog/wizard/commit/776a6d913459ab898b313e939d1f0341f18904f5))

## [1.36.0](https://github.com/PostHog/wizard/compare/v1.35.2...v1.36.0) (2026-03-03)


### Features

* Commandments should be actual commandments ([#306](https://github.com/PostHog/wizard/issues/306)) ([458f68e](https://github.com/PostHog/wizard/commit/458f68e3faa4273ff568b1fed1864970c42e64bd))


### Bug Fixes

* wizard issue notify ([#302](https://github.com/PostHog/wizard/issues/302)) ([8821e8a](https://github.com/PostHog/wizard/commit/8821e8a9f8531eb44b4f7a00286c712143604e05))

## [1.35.2](https://github.com/PostHog/wizard/compare/v1.35.1...v1.35.2) (2026-02-26)


### Bug Fixes

* Fix release link ([#298](https://github.com/PostHog/wizard/issues/298)) ([8ecabff](https://github.com/PostHog/wizard/commit/8ecabffadb162b08df7ac66d32c7ee257e617e31))

## [1.35.1](https://github.com/PostHog/wizard/compare/v1.35.0...v1.35.1) (2026-02-26)


### Bug Fixes

* revert agent sdk ([#294](https://github.com/PostHog/wizard/issues/294)) ([03eea97](https://github.com/PostHog/wizard/commit/03eea971c92d0cdb85c3aeb483c5a85fc5b913a7))

## [1.35.0](https://github.com/PostHog/wizard/compare/v1.34.0...v1.35.0) (2026-02-26)


### Features

* add Node.js skill ([#283](https://github.com/PostHog/wizard/issues/283)) ([12a2a29](https://github.com/PostHog/wizard/commit/12a2a295be31720a291131a9bb4faba7a244c948))
* benchmark tools ([#280](https://github.com/PostHog/wizard/issues/280)) ([0f79a24](https://github.com/PostHog/wizard/commit/0f79a24a7c76c0e11e679c56924cca96731db7eb))
* js-web skill ([#272](https://github.com/PostHog/wizard/issues/272)) ([8435eb9](https://github.com/PostHog/wizard/commit/8435eb97fb05f03528bf45db7c1385fb04dde6b9))
* pass project id ([#285](https://github.com/PostHog/wizard/issues/285)) ([c9d05c9](https://github.com/PostHog/wizard/commit/c9d05c9293448a66b43678afb559b8f859a87434))
* **wizard:** Add User-Agent header to wizard HTTP requests ([#291](https://github.com/PostHog/wizard/issues/291)) ([edae68f](https://github.com/PostHog/wizard/commit/edae68f567986249d149bb0fcd90b9c83ed369b0))

## [1.34.0](https://github.com/PostHog/wizard/compare/v1.33.0...v1.34.0) (2026-02-20)


### Features

* Ruby + Ruby on Rails support ([#276](https://github.com/PostHog/wizard/issues/276)) ([26ac00d](https://github.com/PostHog/wizard/commit/26ac00d3075f5b4704e0479de408e0fe0cc5c32c))

## [1.33.0](https://github.com/PostHog/wizard/compare/v1.32.1...v1.33.0) (2026-02-19)


### Features

* Package manager detection tool ([#277](https://github.com/PostHog/wizard/issues/277)) ([8a6a4af](https://github.com/PostHog/wizard/commit/8a6a4af1ed837892c785307868192410731d3aeb))

## [1.32.1](https://github.com/PostHog/wizard/compare/v1.32.0...v1.32.1) (2026-02-12)


### Bug Fixes

* don't show the entire conversation in error message ([#273](https://github.com/PostHog/wizard/issues/273)) ([1cb52eb](https://github.com/PostHog/wizard/commit/1cb52ebd7dd67f2b2839c65b2920e19cc8816215))

## [1.32.0](https://github.com/PostHog/wizard/compare/v1.31.2...v1.32.0) (2026-02-10)


### Features

* add basic python language skill ([#254](https://github.com/PostHog/wizard/issues/254)) ([e09a4f5](https://github.com/PostHog/wizard/commit/e09a4f55cdf7ba990e4811b626425834b3e88502))
* Add Nuxt.js and Vue ([#260](https://github.com/PostHog/wizard/issues/260)) ([29668c9](https://github.com/PostHog/wizard/commit/29668c9c39d017ed90045299e2783f440227b432))
* Android support ([#262](https://github.com/PostHog/wizard/issues/262)) ([747ec11](https://github.com/PostHog/wizard/commit/747ec112fa997478b6517d5fdc77bc012a59cda3))
* angular support ([#264](https://github.com/PostHog/wizard/issues/264)) ([3f9c3a2](https://github.com/PostHog/wizard/commit/3f9c3a22d1def33df22a53b3222060f3ad8eb5a8))
* astro support ([#267](https://github.com/PostHog/wizard/issues/267)) ([45fa91b](https://github.com/PostHog/wizard/commit/45fa91b06500ea98ccff51cca1203ca8e79f470a))
* fastapi skill ([#251](https://github.com/PostHog/wizard/issues/251)) ([9872950](https://github.com/PostHog/wizard/commit/98729507fc5ecf7e517d1bfdb1dc8df54452c396))
* react native and expo support ([#268](https://github.com/PostHog/wizard/issues/268)) ([e87a903](https://github.com/PostHog/wizard/commit/e87a9030fc96cf695d7bac373743bb58745b5d47))
* SvelteKit support for wizard ([#261](https://github.com/PostHog/wizard/issues/261)) ([c04fc4a](https://github.com/PostHog/wizard/commit/c04fc4a5bb73285c70723ca5ab58ee67e0a9c0ea))
* Swift integration support ([#259](https://github.com/PostHog/wizard/issues/259)) ([8a7e164](https://github.com/PostHog/wizard/commit/8a7e164e397de25ea675e7da899a47e1e1f3d107))
* tanstack router and start support ([#252](https://github.com/PostHog/wizard/issues/252)) ([77509be](https://github.com/PostHog/wizard/commit/77509be0ea0b22876d92a3bd2479364fcaad957a))


### Bug Fixes

* django detection bug ([#258](https://github.com/PostHog/wizard/issues/258)) ([368d89f](https://github.com/PostHog/wizard/commit/368d89f08938ddfa7e05d4eb18bac04890fac65d))
* Explicitly disallow reading .env file contents, add local-only .env write tool ([#263](https://github.com/PostHog/wizard/issues/263)) ([5e6bbe7](https://github.com/PostHog/wizard/commit/5e6bbe74b6c14172fcb4684e0d55cf73e502c8e7))

## [1.31.2](https://github.com/PostHog/wizard/compare/v1.31.1...v1.31.2) (2026-02-03)


### Bug Fixes

* changes based on the `wizard remark` event ([#249](https://github.com/PostHog/wizard/issues/249)) ([7de6b67](https://github.com/PostHog/wizard/commit/7de6b679af6bfbf7a731541caa61cdeb11d93458))

## [1.31.1](https://github.com/PostHog/wizard/compare/v1.31.0...v1.31.1) (2026-01-27)


### Bug Fixes

* break the handlSDKMessage loop after agent completed successfully ([#246](https://github.com/PostHog/wizard/issues/246)) ([80a71ec](https://github.com/PostHog/wizard/commit/80a71ec5a068743666633856e811d705abde35e4))

## [1.31.0](https://github.com/PostHog/wizard/compare/v1.30.0...v1.31.0) (2026-01-22)


### Features

* Transmit remarks about integration docs defects on conclusion ([#243](https://github.com/PostHog/wizard/issues/243)) ([909baaf](https://github.com/PostHog/wizard/commit/909baaf229a082b9f842fa215a520c87b5b1c359))


### Bug Fixes

* use EU subdomain for MCP OAuth routing ([#240](https://github.com/PostHog/wizard/issues/240)) ([3120d79](https://github.com/PostHog/wizard/commit/3120d7988db41b808338b7e54d47a5e0fcbcd74c))

## [1.30.0](https://github.com/PostHog/wizard/compare/v1.29.0...v1.30.0) (2026-01-21)


### Features

* laravel wizard support ([#238](https://github.com/PostHog/wizard/issues/238)) ([fe5a220](https://github.com/PostHog/wizard/commit/fe5a220c91752a9e2886140e72f4881447322b15))

## [1.29.0](https://github.com/PostHog/wizard/compare/v1.28.0...v1.29.0) (2026-01-21)


### Features

* flask init support ([#234](https://github.com/PostHog/wizard/issues/234)) ([5fe71fe](https://github.com/PostHog/wizard/commit/5fe71fe73f5003878b80edb1faf812a71eefb5a7))

## [1.28.0](https://github.com/PostHog/wizard/compare/v1.27.1...v1.28.0) (2026-01-20)


### Features

* anthropic status check ([#236](https://github.com/PostHog/wizard/issues/236)) ([8415459](https://github.com/PostHog/wizard/commit/84154594e693f3f0d012519b4d92261fe9bdf9d4))

## [1.27.1](https://github.com/PostHog/wizard/compare/v1.27.0...v1.27.1) (2026-01-20)


### Bug Fixes

* Resilience to Agent SDK cleanup burps ([#231](https://github.com/PostHog/wizard/issues/231)) ([7572038](https://github.com/PostHog/wizard/commit/75720385542293d3a0114415edc3fe5582fbb377))

## [1.27.0](https://github.com/PostHog/wizard/compare/v1.26.0...v1.27.0) (2026-01-19)


### Features

* django skill ([#230](https://github.com/PostHog/wizard/issues/230)) ([f18d7d2](https://github.com/PostHog/wizard/commit/f18d7d21ac9b0193febdc8e09b6080d05de454a8))

## [1.26.0](https://github.com/PostHog/wizard/compare/v1.25.0...v1.26.0) (2026-01-15)


### Features

* add region param and OAuth option for MCP setup ([#220](https://github.com/PostHog/wizard/issues/220)) ([bd2a09d](https://github.com/PostHog/wizard/commit/bd2a09d76b1fa1197a3ef0c1cb2a24f4b9f13253))
* Updates for skill use and skill installation ([#222](https://github.com/PostHog/wizard/issues/222)) ([11654c4](https://github.com/PostHog/wizard/commit/11654c41496776119df2905c85a1776745d50afa))


### Bug Fixes

* ci copy ([#224](https://github.com/PostHog/wizard/issues/224)) ([7d12a39](https://github.com/PostHog/wizard/commit/7d12a39f28042733e61c9877f05e2a7df94d5547))

## [1.25.0](https://github.com/PostHog/wizard/compare/v1.24.0...v1.25.0) (2026-01-12)


### Features

* react router agent ([#215](https://github.com/PostHog/wizard/issues/215)) ([0a8f918](https://github.com/PostHog/wizard/commit/0a8f9185f544d436939fac5e5829ae39bc221faf))
* Use bigger safe tools list ([#218](https://github.com/PostHog/wizard/issues/218)) ([6d819cd](https://github.com/PostHog/wizard/commit/6d819cd07485cb42c80f3a75ed5073ea76e745c8))

## [1.24.0](https://github.com/PostHog/wizard/compare/v1.23.0...v1.24.0) (2026-01-09)


### Features

* CI mode for wizard ([#216](https://github.com/PostHog/wizard/issues/216)) ([3bf2558](https://github.com/PostHog/wizard/commit/3bf255891590c5743a7115f4bff29e68bcd9fc34))

## [1.23.0](https://github.com/PostHog/wizard/compare/v1.22.0...v1.23.0) (2026-01-08)


### Features

* use llm gateway service ([#211](https://github.com/PostHog/wizard/issues/211)) ([9dc13af](https://github.com/PostHog/wizard/commit/9dc13af819841013512aba9fa847c92ded7cd217))


### Bug Fixes

* **ci:** incorrect action name ([9b53b22](https://github.com/PostHog/wizard/commit/9b53b22e4ed4bcd9b4d802160beab02c6303bb0f))
* **ci:** invalid yaml syntax ([810d910](https://github.com/PostHog/wizard/commit/810d910ca16a6f22d2c67d9ffac17e673ffa50f2))
* **ci:** use correct input names ([370bfc7](https://github.com/PostHog/wizard/commit/370bfc79f17dc97e66e3db56e6f33240ab4f5b75))

## [1.22.0](https://github.com/PostHog/wizard/compare/v1.21.1...v1.22.0) (2025-12-17)


### Features

* Add insight and dashboard creation scopes ([#200](https://github.com/PostHog/wizard/issues/200)) ([eb9617f](https://github.com/PostHog/wizard/commit/eb9617f62aaeaf6e9e8d0c882293088170e08347))

## [1.21.1](https://github.com/PostHog/wizard/compare/v1.21.0...v1.21.1) (2025-12-15)


### Bug Fixes

* Remove `posthog/agent`, directly integrate with CASDK ([#196](https://github.com/PostHog/wizard/issues/196)) ([db8e745](https://github.com/PostHog/wizard/commit/db8e745dc4bff5503ad734741e3bf5945ed4e46a))

## [1.21.0](https://github.com/PostHog/wizard/compare/v1.20.0...v1.21.0) (2025-12-04)


### Features

* update mcp installations ([#191](https://github.com/PostHog/wizard/issues/191)) ([742fb33](https://github.com/PostHog/wizard/commit/742fb33c9f9f82d9f8c29fdb307c6663b648383d))


### Bug Fixes

* Update e2e deps for react and next ([#192](https://github.com/PostHog/wizard/issues/192)) ([c6ae6d9](https://github.com/PostHog/wizard/commit/c6ae6d9bb22db37b5c899d9a6aa254b3c37acd28))

## [1.20.0](https://github.com/PostHog/wizard/compare/v1.19.0...v1.20.0) (2025-12-02)


### Features

* generalized agent runner and MCP error detection ([#176](https://github.com/PostHog/wizard/issues/176)) ([fba19b3](https://github.com/PostHog/wizard/commit/fba19b332001c1238bb405f1fc97a233e0e07df1))
* use trusted publishing for the npm package ([#184](https://github.com/PostHog/wizard/issues/184)) ([8153876](https://github.com/PostHog/wizard/commit/8153876233c560a4b98a69090cb20fa94abe518c))


### Bug Fixes

* correct repository URLs to use 'PostHog' ([#187](https://github.com/PostHog/wizard/issues/187)) ([dcf58fa](https://github.com/PostHog/wizard/commit/dcf58fa6d196453c8795e337c922b88978481cc8))
* update Node version from 18 to 24 in publishing workflow ([#186](https://github.com/PostHog/wizard/issues/186)) ([93374dc](https://github.com/PostHog/wizard/commit/93374dc6a4834771ac5f5c3fbda5ada56054d28e))
* update node-forge versions from transitive deps ([#188](https://github.com/PostHog/wizard/issues/188)) ([84365f6](https://github.com/PostHog/wizard/commit/84365f6b820ea8aa6683fdf149f1ab536c6d0fee))

## [1.19.0](https://github.com/PostHog/wizard/compare/v1.18.0...v1.19.0) (2025-11-26)


### Features

* Migrate to pnpm 10 ([#181](https://github.com/PostHog/wizard/issues/181)) ([e5b2112](https://github.com/PostHog/wizard/commit/e5b21121ddd0aef8d264cf2c646909d5dffca0c4))


### Bug Fixes

* use dynamic import to fix ESM/CJS startup ([#182](https://github.com/PostHog/wizard/issues/182)) ([a0b84be](https://github.com/PostHog/wizard/commit/a0b84be50755d65d07aadb02e2f85d01dc15c949))

## [1.18.0](https://github.com/PostHog/wizard/compare/v1.17.0...v1.18.0) (2025-11-20)


### Features

* add introspect scope ([e386083](https://github.com/PostHog/wizard/commit/e3860831fa3d3cbc232330ce7b22eb3230f51285))

## [1.17.0](https://github.com/PostHog/wizard/compare/v1.16.2...v1.17.0) (2025-11-17)


### Features

* add codex mcp client ([#157](https://github.com/PostHog/wizard/issues/157)) ([5051759](https://github.com/PostHog/wizard/commit/5051759da0980ca773d6550b22ab7c9bad519436))

## [1.16.2](https://github.com/PostHog/wizard/compare/v1.16.1...v1.16.2) (2025-11-17)


### Bug Fixes

* Claude Code support for MCP server installation ([#169](https://github.com/PostHog/wizard/issues/169)) ([98589b9](https://github.com/PostHog/wizard/commit/98589b9899b97738ba3359eac39f37cb2c182e99))
* **mcp:** add protocol explicitly ([#174](https://github.com/PostHog/wizard/issues/174)) ([a37c1b2](https://github.com/PostHog/wizard/commit/a37c1b2a50899e970351111e6acfa7cd90d251e7))

## [1.16.1](https://github.com/PostHog/wizard/compare/v1.16.0...v1.16.1) (2025-11-06)


### Bug Fixes

* MCP connection should happen over HTTPS ([#167](https://github.com/PostHog/wizard/issues/167)) ([aa9bcc2](https://github.com/PostHog/wizard/commit/aa9bcc2ad6fb7ef9871ed52d49827c78f75944db))

## [1.16.0](https://github.com/PostHog/wizard/compare/v1.15.0...v1.16.0) (2025-10-28)


### Features

* @posthog/agent integrations for Next.js ([#160](https://github.com/PostHog/wizard/issues/160)) ([f95b78c](https://github.com/PostHog/wizard/commit/f95b78c6475a583f5e47c0af8650d77fe5a0ef49))

## [1.15.0](https://github.com/PostHog/wizard/compare/v1.14.0...v1.15.0) (2025-10-24)


### Features

* **mcp:** local mcp server management ([#151](https://github.com/PostHog/wizard/issues/151)) ([f40e4be](https://github.com/PostHog/wizard/commit/f40e4bee80706c355e800810d6c2a211777ed383))
* repace cli flow with oauth ([#158](https://github.com/PostHog/wizard/issues/158)) ([38e0811](https://github.com/PostHog/wizard/commit/38e0811fe0077cd60de58502e50998f2794d836c))


### Bug Fixes

* make 429 error more descriptive ([#149](https://github.com/PostHog/wizard/issues/149)) ([b7955af](https://github.com/PostHog/wizard/commit/b7955af8bf663a926d684d625a792294265e99fe))

## [1.14.0](https://github.com/PostHog/wizard/compare/v1.13.2...v1.14.0) (2025-09-10)


### Features

* allow feature selection during MCP setup ([#140](https://github.com/PostHog/wizard/issues/140)) ([91ff2ef](https://github.com/PostHog/wizard/commit/91ff2efe131e32a28cfb336b449f0d99b2fb1e22))


### Bug Fixes

* support node 22 ([#142](https://github.com/PostHog/wizard/issues/142)) ([11d4edb](https://github.com/PostHog/wizard/commit/11d4edb778fd1b6284a8d223af51ebded35d0ea4))

## [1.13.2](https://github.com/PostHog/wizard/compare/v1.13.1...v1.13.2) (2025-09-02)


### Bug Fixes

* improve error capturing for claude code mcp client ([#138](https://github.com/PostHog/wizard/issues/138)) ([2dcf799](https://github.com/PostHog/wizard/commit/2dcf799a968508b28647986a6033f1f64acd1284))

## [1.13.1](https://github.com/PostHog/wizard/compare/v1.13.0...v1.13.1) (2025-08-22)


### Bug Fixes

* better input check in abortIfCancelled ([#131](https://github.com/PostHog/wizard/issues/131)) ([7ac009a](https://github.com/PostHog/wizard/commit/7ac009a3fa354677232936c69ff64db0aea1c4f4))

## [1.13.0](https://github.com/PostHog/wizard/compare/v1.12.0...v1.13.0) (2025-08-21)


### Features

* add zed mcp client ([#128](https://github.com/PostHog/wizard/issues/128)) ([2ac413e](https://github.com/PostHog/wizard/commit/2ac413ed4c4b7d862aabf76977969fe871dfe696))


### Bug Fixes

* wrap claude code mcp error to avoid logging exceptions ([#130](https://github.com/PostHog/wizard/issues/130)) ([41e8296](https://github.com/PostHog/wizard/commit/41e8296905bae0d1f2a2218ed3857c3301f80312))

## [1.12.0](https://github.com/PostHog/wizard/compare/v1.11.0...v1.12.0) (2025-08-21)


### Features

* add vscode mcp client ([#126](https://github.com/PostHog/wizard/issues/126)) ([380ee5b](https://github.com/PostHog/wizard/commit/380ee5b009c54504512c888f89b4db4bf90b5127))

## [1.11.0](https://github.com/PostHog/wizard/compare/v1.10.1...v1.11.0) (2025-08-21)


### Features

* add support for claude code as an MCP client ([#122](https://github.com/PostHog/wizard/issues/122)) ([0419a7d](https://github.com/PostHog/wizard/commit/0419a7d35d8993cf17c37a05fa831f44497c4609))
* beautify mcp cli and add client selection ([#123](https://github.com/PostHog/wizard/issues/123)) ([f6a7e03](https://github.com/PostHog/wizard/commit/f6a7e03e9eb328691a880add97439821fdd49bf1))


### Bug Fixes

* use /sse for cursor ([#121](https://github.com/PostHog/wizard/issues/121)) ([1b942a4](https://github.com/PostHog/wizard/commit/1b942a499e66d461b3da7e14fa53c9a5db9ee4e5))
* vercel env var provider lower case error ([#125](https://github.com/PostHog/wizard/issues/125)) ([34e2790](https://github.com/PostHog/wizard/commit/34e27907a5608b827554554b63ca5e9ea2a434fb))

## [1.10.1](https://github.com/PostHog/wizard/compare/v1.10.0...v1.10.1) (2025-08-19)


### Bug Fixes

* remove /ingest/flags ([#119](https://github.com/PostHog/wizard/issues/119)) ([0431750](https://github.com/PostHog/wizard/commit/043175017954aa1889d8ca6ebbaf2ee8fdd37fed))

## [1.10.0](https://github.com/PostHog/wizard/compare/v1.9.0...v1.10.0) (2025-08-12)


### Features

* prevent users from running wizard in non tty env ([#114](https://github.com/PostHog/wizard/issues/114)) ([e588d96](https://github.com/PostHog/wizard/commit/e588d96743469ac6176b174e33ade51875e6c8dd))

## [1.9.0](https://github.com/PostHog/wizard/compare/v1.8.7...v1.9.0) (2025-07-29)


### Features

* Event setup mode ([#94](https://github.com/PostHog/wizard/issues/94)) ([c412501](https://github.com/PostHog/wizard/commit/c4125016b257d9b25ce5f95f8d4d8262324ce2d7))

## [1.8.7](https://github.com/PostHog/wizard/compare/v1.8.5...v1.8.7) (2025-07-25)


### Bug Fixes

* don't import mock server in prod ([#109](https://github.com/PostHog/wizard/issues/109)) ([8601e3c](https://github.com/PostHog/wizard/commit/8601e3c824a27a6c7cefc87ac7787cbae80d6815))


### Miscellaneous Chores

* release 1.8.7 ([a7e175d](https://github.com/PostHog/wizard/commit/a7e175d74831f9f438d4a16c985dc9a0911b1c57))

## [1.8.5](https://github.com/PostHog/wizard/compare/v1.8.2...v1.8.3) (2025-07-25)


### Bug Fixes

* don't import e2e tests ([#107](https://github.com/PostHog/wizard/issues/107)) ([7818f18](https://github.com/PostHog/wizard/commit/7818f1857d5c38940370aacbbb8e1ab0165a779c))

## [1.8.1](https://github.com/PostHog/wizard/compare/v1.8.0...v1.8.1) (2025-07-15)


### Bug Fixes

* capture query errors explicitely ([#100](https://github.com/PostHog/wizard/issues/100)) ([e0e860a](https://github.com/PostHog/wizard/commit/e0e860ae02d79318250361939dea666da7d55040))
* getting terminal width ([#98](https://github.com/PostHog/wizard/issues/98)) ([d2a1346](https://github.com/PostHog/wizard/commit/d2a134610746e303be8b5a8a1bda4f890ee8299a))

## [1.8.0](https://github.com/PostHog/wizard/compare/v1.7.1...v1.8.0) (2025-07-11)


### Features

* support gemini models for generation ([#95](https://github.com/PostHog/wizard/issues/95)) ([97934e2](https://github.com/PostHog/wizard/commit/97934e251d45b6fd3b3349deee61f0701e7a83c0))

## [1.7.1](https://github.com/PostHog/wizard/compare/v1.7.0...v1.7.1) (2025-07-10)


### Bug Fixes

* track exception properties correctly ([#92](https://github.com/PostHog/wizard/issues/92)) ([c817db7](https://github.com/PostHog/wizard/commit/c817db7278ea67d1c363b0849be9c0524aefdfbf))

## [1.7.0](https://github.com/PostHog/wizard/compare/v1.6.2...v1.7.0) (2025-07-09)


### Features

* track uncaught errors in the wizard ([#89](https://github.com/PostHog/wizard/issues/89)) ([005d534](https://github.com/PostHog/wizard/commit/005d5344325f0b33e6d5d6d2a71f21b2c6d14683))

## [1.6.2](https://github.com/PostHog/wizard/compare/v1.6.1...v1.6.2) (2025-07-09)


### Bug Fixes

* drop --eu flag ([#87](https://github.com/PostHog/wizard/issues/87)) ([55dee68](https://github.com/PostHog/wizard/commit/55dee68794ca114c176fdc7335cc0378db72a3d6))

## [1.6.1](https://github.com/PostHog/wizard/compare/v1.6.0...v1.6.1) (2025-07-08)


### Bug Fixes

* always ask for dirty repo ([#84](https://github.com/PostHog/wizard/issues/84)) ([9657f35](https://github.com/PostHog/wizard/commit/9657f35d7d23ad374283e66242903d59163c7182))
* handle React 19 legacy peer deps ([#85](https://github.com/PostHog/wizard/issues/85)) ([ddd77a1](https://github.com/PostHog/wizard/commit/ddd77a1887e0acf04e353981a96509d91ae64175))

## [1.6.0](https://github.com/PostHog/wizard/compare/v1.5.3...v1.6.0) (2025-07-08)


### Features

* allow package manager selection in ambiguous environment ([#82](https://github.com/PostHog/wizard/issues/82)) ([82c1ace](https://github.com/PostHog/wizard/commit/82c1ace0ef14f7729068a235409c0c754d00c735))
* make --default the default, and add an --eu flag to make things simpler ([#81](https://github.com/PostHog/wizard/issues/81)) ([3904f4f](https://github.com/PostHog/wizard/commit/3904f4f9e85824ba128a90c07a5888b72805ef2a))

## [1.5.3](https://github.com/PostHog/wizard/compare/v1.5.2...v1.5.3) (2025-07-03)


### Bug Fixes

* remove pr comment at end of workflow ([#79](https://github.com/PostHog/wizard/issues/79)) ([a858f5b](https://github.com/PostHog/wizard/commit/a858f5bb859545b7020d4f1ed8b88e5972878a22))

## [1.5.2](https://github.com/PostHog/wizard/compare/v1.4.0...v1.5.2) (2025-06-30)


### Bug Fixes

* be explicit about defaults in docs ([#77](https://github.com/PostHog/wizard/issues/77)) ([9f33e53](https://github.com/PostHog/wizard/commit/9f33e53d4db2e7c1e32a0e7b517b5996ee0ceed3))
* remove router import ([#75](https://github.com/PostHog/wizard/issues/75)) ([1fc8872](https://github.com/PostHog/wizard/commit/1fc8872581809614dab05cb2db84663aad1a447f))

## [1.4.0](https://github.com/PostHog/wizard/compare/v1.3.1...v1.4.0) (2025-06-25)


### Features

* add Astro support to PostHog Wizard ([#67](https://github.com/PostHog/wizard/issues/67)) ([7d28b6a](https://github.com/PostHog/wizard/commit/7d28b6ab5b5da2c756107b4f06c064010af586c6))

## [1.3.1](https://github.com/PostHog/wizard/compare/v1.3.0...v1.3.1) (2025-06-23)


### Bug Fixes

* package not installed tracked twice ([#66](https://github.com/PostHog/wizard/issues/66)) ([31fe452](https://github.com/PostHog/wizard/commit/31fe45221d2d5354fec50125d554652dbba95bbb))
* supported client detection ([#68](https://github.com/PostHog/wizard/issues/68)) ([60a96b1](https://github.com/PostHog/wizard/commit/60a96b1669e10a0aa74f21d69faa2d400d3db495))

## [1.3.0](https://github.com/PostHog/wizard/compare/v1.2.2...v1.3.0) (2025-06-06)


### Features

* next instrumentation ([#59](https://github.com/PostHog/wizard/issues/59)) ([a6114bd](https://github.com/PostHog/wizard/commit/a6114bd54698fcfa5b2953882bc1f0548ee75115))

## [1.2.2](https://github.com/PostHog/wizard/compare/v1.2.1...v1.2.2) (2025-06-02)


### Bug Fixes

* remove parsing from mcp configs ([#56](https://github.com/PostHog/wizard/issues/56)) ([e89d75a](https://github.com/PostHog/wizard/commit/e89d75a9ab4daf3729c8472214694646ee8aca16))

## [1.2.1](https://github.com/PostHog/wizard/compare/v1.2.0...v1.2.1) (2025-06-02)


### Bug Fixes

* do not suggest mcp installation for EU cloud users ([#54](https://github.com/PostHog/wizard/issues/54)) ([e3010d8](https://github.com/PostHog/wizard/commit/e3010d82f486d2be06e07ca2a282aa7ebaffd640))

## [1.2.0](https://github.com/PostHog/wizard/compare/v1.1.0...v1.2.0) (2025-06-02)


### Features

* setup mcp server automatically on install ([#48](https://github.com/PostHog/wizard/issues/48)) ([0b6b0b5](https://github.com/PostHog/wizard/commit/0b6b0b5414d0c66c248cea49f313589a94eefe09))

## [1.1.0](https://github.com/PostHog/wizard/compare/v1.0.0...v1.1.0) (2025-05-21)


### Features

* enable exception autocapture for all users ([#39](https://github.com/PostHog/wizard/issues/39)) ([0605bbd](https://github.com/PostHog/wizard/commit/0605bbd14cc11d8383005d9d9cd78380cb7347fa))

## 1.0.0 (2025-05-16)


### Features

* add --signup flag for new users ([#19](https://github.com/PostHog/wizard/issues/19)) ([09b4ca8](https://github.com/PostHog/wizard/commit/09b4ca888d9d3bd8402e64baea711ff54e15918a))
* allow install dir as a param ([b1db800](https://github.com/PostHog/wizard/commit/b1db80044140e4584794b31b3c54355a0224f272))
* allow install dir as a param ([55a326a](https://github.com/PostHog/wizard/commit/55a326a05b760fdb32b08fe2324bced529abb5eb))
* analytics for the wizard ([70777c0](https://github.com/PostHog/wizard/commit/70777c0ea0d559218ed0ad350c9fea2395f89d82))
* detect env var prefix + imports in react ([#13](https://github.com/PostHog/wizard/issues/13)) ([2f5e29d](https://github.com/PostHog/wizard/commit/2f5e29d6779d67576a86d668e874b34ba5944bb1))
* posthog analytics setup ([4ee3719](https://github.com/PostHog/wizard/commit/4ee3719a336f0f23689124b496f79d22cb3ba112))
* react support ([1140189](https://github.com/PostHog/wizard/commit/1140189acfb78c139e6f242152b46abb3dca5a8f))
* **react-native:** react native wizard ([#18](https://github.com/PostHog/wizard/issues/18)) ([2a704f7](https://github.com/PostHog/wizard/commit/2a704f71b3e1407715037f7ab5126bb796b80453))
* reverse proxy, get host from api ([307cd12](https://github.com/PostHog/wizard/commit/307cd121919f2c0d8a09ea6258a120fbe9e371f3))
* support install dir env var ([e02f04c](https://github.com/PostHog/wizard/commit/e02f04c1ff1fde6ce4c0f224bab87a10e4efdf2f))
* **svelte:** add svelte support ([#16](https://github.com/PostHog/wizard/issues/16)) ([75822a0](https://github.com/PostHog/wizard/commit/75822a0a09f545170559ff835b4cdbaf9498d770))
* uploading env vars to an external provider ([#32](https://github.com/PostHog/wizard/issues/32)) ([b99e4b2](https://github.com/PostHog/wizard/commit/b99e4b2d55a137b6181c9149ed25cb9fefb42cc1))
* use temporary hash to auth, add prettier formatting ([65f6cca](https://github.com/PostHog/wizard/commit/65f6ccab5ccd09081089d300525dc1e698e84453))
* **wip:** add core openai setup for nextjs ([2819694](https://github.com/PostHog/wizard/commit/281969439b585f9a878927f960f979cf7d2b529d))
* **wip:** auth login ([4b11ead](https://github.com/PostHog/wizard/commit/4b11ead684db1fb59c2471dff50171121cd35dd9))
* **wip:** initial setup ([aed6d6f](https://github.com/PostHog/wizard/commit/aed6d6f90e090376d8f0d3bb1470222be1ffbe50))
* **wip:** login with posthog ([6cf2133](https://github.com/PostHog/wizard/commit/6cf2133f89fde192498990ecbd58135545d763c5))
* **wip:** pull out nextjs internals ([e5cd0bf](https://github.com/PostHog/wizard/commit/e5cd0bfb1c61edb777b7ceb730ecefe59f0f787e))
* **wip:** pulling out nextjs ([ae72ffd](https://github.com/PostHog/wizard/commit/ae72ffd77a5972a5a3a5f295a035289c9eb8e012))
* **wip:** react setup ([7fb1d34](https://github.com/PostHog/wizard/commit/7fb1d34b01e94b5dcf0923ab3c9d6e12bd0a18a5))
* **wip:** react support ([009cc5a](https://github.com/PostHog/wizard/commit/009cc5af9c506cc05b02ed4af874a720eff5cce7))
* workflow for modifying files ([f7616d5](https://github.com/PostHog/wizard/commit/f7616d54784ed1d295bec5e1bcb86fd444160334))


### Bug Fixes

* add back some changes from merge ([658483a](https://github.com/PostHog/wizard/commit/658483a25cafe42670a8093f78c2665aea529f96))
* add env vars if they don't exist ([3d4c92f](https://github.com/PostHog/wizard/commit/3d4c92f9634a25b30d3f096729c32591b9b42fb6))
* add react option when not detected ([c318d6e](https://github.com/PostHog/wizard/commit/c318d6ea53c23c7e208d97cdcc1252176351dd6b))
* add react option when not detected ([8fec618](https://github.com/PostHog/wizard/commit/8fec61888b9ecf8b535124ffac079d2b2fc90f76))
* add shutdown ([587207d](https://github.com/PostHog/wizard/commit/587207dee635877b6a76fd162e84c1c59cb94557))
* always add env vars, remove posthog-js and posthog-node from pages example app ([901bc9d](https://github.com/PostHog/wizard/commit/901bc9dd240742114cd3d5a9812363d709b3fa30))
* ask for eu cloud ([5fde909](https://github.com/PostHog/wizard/commit/5fde909287d1114f5fc888051009c888f264a2d5))
* ask for eu cloud ([c84610a](https://github.com/PostHog/wizard/commit/c84610a3bf189256104445da57ac0705a170b811))
* bump version ([b8ef000](https://github.com/PostHog/wizard/commit/b8ef000ae4a330c5d756ae80d0001a32683ad0df))
* do not choose cloud region on default ([57ac2ca](https://github.com/PostHog/wizard/commit/57ac2ca77213ff779ded52f713b2725e6ecfa9ef))
* move cloud region prompt location ([cfd6be1](https://github.com/PostHog/wizard/commit/cfd6be1c64963e315626ca5548366724e55babc5))
* remove dotenv ([51b7f6d](https://github.com/PostHog/wizard/commit/51b7f6dc018f6cdc09d5fb5462f094bf4b933258))
* remove newline char for vercel ([#36](https://github.com/PostHog/wizard/issues/36)) ([ef8f862](https://github.com/PostHog/wizard/commit/ef8f862aca082d2ab396219d5a582e1cc858b5e4))
* remove package version detection which is pulling from local app ([6eaf704](https://github.com/PostHog/wizard/commit/6eaf704671ff86ff49bdb105ae9308a55008933f))
* remove version from nextjs wizard ([c36694c](https://github.com/PostHog/wizard/commit/c36694cea5b2b7639e6d1e101a245481b12f4517))
* run prettier ([b02f032](https://github.com/PostHog/wizard/commit/b02f0320387730bc4304c9b7a2f118e6b81c470a))
* some linting changes ([f09b267](https://github.com/PostHog/wizard/commit/f09b2676ffd1be8443052a9c1af7ff347e333e31))
* typo ([cadc991](https://github.com/PostHog/wizard/commit/cadc991b9f0f08641a65680fc77a25b071620d4a))
* typo in nextjs wizard success state ([1dacb3b](https://github.com/PostHog/wizard/commit/1dacb3bcdb7cccb065c9ccd69cf7f29a85c51648))
* typo in nextjs wizard success state ([84eccba](https://github.com/PostHog/wizard/commit/84eccbab81cf60e4d877a3414d1ff6f2dcf19705))
* update bin in package.json ([3cf2b25](https://github.com/PostHog/wizard/commit/3cf2b250938ae42c65160ddf1b41e7db6c825e53))
* update docs ([22896e8](https://github.com/PostHog/wizard/commit/22896e8f4acad8067f104217014e30ec24833820))
* update nextjs pages docs ([41f868b](https://github.com/PostHog/wizard/commit/41f868bfea34984e07a028d0ebe6c35c440524b6))
* use internal-t host url ([3bb626b](https://github.com/PostHog/wizard/commit/3bb626ba34b5b0ae20cce170ca0ff371c3eeee2f))
* use wizard hash in headers to get data ([de3fdfe](https://github.com/PostHog/wizard/commit/de3fdfe82a8b92896b2e700d3a5b2995463fe88e))

## Changelog
