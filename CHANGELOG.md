# Changelog

## [0.5.0](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.4.3...finna-mcp-app-v0.5.0) (2026-12-27)


### Features

* `library_title` tells what the catalogue says about one title, and which libraries Finna knows to have it ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))
* **public:** search what Finland's libraries have, without a sign-in ([#25](https://github.com/chenhunghan/finna-mcp-app/issues/25)) ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))


### Bug Fixes

* a search in all libraries says when more than the one it names have a title ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))
* a search names OCLC too, when a part of a record comes from there ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))
* a search offers no page that it would refuse, and cuts titles and names that are very long ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))
* a search says when results couldn't be read, instead of "nothing found" ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))
* a search takes empty values for what's optional, which some assistants send ([35fdfc6](https://github.com/chenhunghan/finna-mcp-app/commit/35fdfc694cd1ef04baab88f0af4c4fd28368c524))

## [0.4.3](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.4.2...finna-mcp-app-v0.4.3) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#23](https://github.com/chenhunghan/finna-mcp-app/issues/23)) ([6a25118](https://github.com/chenhunghan/finna-mcp-app/commit/6a25118bab0d2784c1ea578301b0a22cb87ebb39))

## [0.4.2](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.4.1...finna-mcp-app-v0.4.2) (2026-12-25)


### Bug Fixes

* a refusal counts as soon as it begins, also when the rest is lost ([#21](https://github.com/chenhunghan/finna-mcp-app/issues/21)) ([8d60729](https://github.com/chenhunghan/finna-mcp-app/commit/8d60729215c9f2455df525c554322b26f984a482))

## [0.4.1](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.4.0...finna-mcp-app-v0.4.1) (2026-12-25)


### Bug Fixes

* a lost connection never keeps later questions waiting ([#19](https://github.com/chenhunghan/finna-mcp-app/issues/19)) ([b7df049](https://github.com/chenhunghan/finna-mcp-app/commit/b7df049ce2c3780507df2b4a7e2d0176938e0176))

## [0.4.0](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.3.1...finna-mcp-app-v0.4.0) (2026-12-25)


### Features

* ask the library from Finland, and say where a refused request went through ([#17](https://github.com/chenhunghan/finna-mcp-app/issues/17)) ([589a930](https://github.com/chenhunghan/finna-mcp-app/commit/589a930ee09bf9dc25309ffc19fc966f71591391))

## [0.3.1](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.3.0...finna-mcp-app-v0.3.1) (2026-12-25)


### Bug Fixes

* don't call the card number and PIN wrong when the library's system couldn't check them ([74641f5](https://github.com/chenhunghan/finna-mcp-app/commit/74641f57eeafc24209167167151128945ccf71ec))
* keep working when the first visitor leaves while the encryption key loads ([74641f5](https://github.com/chenhunghan/finna-mcp-app/commit/74641f57eeafc24209167167151128945ccf71ec))
* stay logged in when the library's site shows a maintenance page ([74641f5](https://github.com/chenhunghan/finna-mcp-app/commit/74641f57eeafc24209167167151128945ccf71ec))

## [0.3.0](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.2.0...finna-mcp-app-v0.3.0) (2026-12-25)


### Features

* assistants may use this in routines, and are told to be proactive ([#12](https://github.com/chenhunghan/finna-mcp-app/issues/12)) ([fe9fc15](https://github.com/chenhunghan/finna-mcp-app/commit/fe9fc15b61b3123cf95578301b19b3472b11b38c))


### Bug Fixes

* allow 5 logins in any hour and 10 in any day, not almost twice as many ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* ask for this server's PIN on every link once somebody has logged in ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* go on after the encryption key couldn't be loaded once ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* keep a second between the library's pages when you ask several things at once ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* never send a change with another login than the one it was made for ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* note a refused PIN for the card it's from, when another was chosen meanwhile ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* notice when another card is chosen on the library's site during a change ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* say so when "renew everything" leaves out loans past the fourth page ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* say that a change's outcome is unknown when this server was interrupted ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* say which loans were renewed when the next card can't be opened ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* send a card number and PIN only to the library they were typed for ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* tell what really happened to a change, and send it only to the right card ([#10](https://github.com/chenhunghan/finna-mcp-app/issues/10)) ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))
* try a card's PIN once, on whichever page the library refuses it, and not again when the card is shown later ([45fe106](https://github.com/chenhunghan/finna-mcp-app/commit/45fe10611bd334c30fbdec1e5cf2afe1da96f811))

## [0.2.0](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.1.1...finna-mcp-app-v0.2.0) (2026-12-23)


### Features

* say on a pressed button that its answer is on its way ([#8](https://github.com/chenhunghan/finna-mcp-app/issues/8)) ([3b37484](https://github.com/chenhunghan/finna-mcp-app/commit/3b374842785a7897ba612d8adfa0edde13d20cb7))


### Bug Fixes

* tell Muse that /token also refreshes access ([3b37484](https://github.com/chenhunghan/finna-mcp-app/commit/3b374842785a7897ba612d8adfa0edde13d20cb7))

## [0.1.1](https://github.com/chenhunghan/finna-mcp-app/compare/finna-mcp-app-v0.1.0...finna-mcp-app-v0.1.1) (2026-12-23)


### Bug Fixes

* never take the start of a page that is too large for the whole page ([#4](https://github.com/chenhunghan/finna-mcp-app/issues/4)) ([2e1833f](https://github.com/chenhunghan/finna-mcp-app/commit/2e1833fbcc4c94bfe56de9e5d949a1914331c427))


### Documentation

* list each release in the official MCP registry ([#7](https://github.com/chenhunghan/finna-mcp-app/issues/7)) ([404dedf](https://github.com/chenhunghan/finna-mcp-app/commit/404dedff1daed44dee3db0078bc8d33c29f4e8a4))

## 0.1.0 (2026-12-23)


### Features

* self-hosted MCP server for people's own library accounts on Finna ([f5733d2](https://github.com/chenhunghan/finna-mcp-app/commit/f5733d251d8dbfe1780a3777d463a72c8d285cd6))


### Bug Fixes

* ask for Node.js 22.19, which building it needs ([#2](https://github.com/chenhunghan/finna-mcp-app/issues/2)) ([a912c5c](https://github.com/chenhunghan/finna-mcp-app/commit/a912c5c561adf744f00df5f64aa29b1b30b9c523))
