# Finna's open catalogue

What `src/catalogue/` relies on, as seen at `api.finna.fi` on 27 December 2026, without a login and with an honest `User-Agent`. What's a guess says so. The [API's description](https://api.finna.fi/swagger-ui/) doesn't tell most of this.

## Terms

From the [terms of use](https://www.kiwi.fi/spaces/Finna/pages/53839699/Finna+API+Terms+of+Use), read on 27 December 2026:

- No registration. The National Library may ask for one later, to limit the load.
- The data is under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Pictures and other things that a record links to aren't: each has terms of its own. So nothing here gives pictures.
- They ask, without requiring it, that Finna.fi, the organisations that made the data, and OCLC are named. Each answer that shows a title does it.
- They name no number of requests. A page of results has 100 at most.

## Searching

- `/v1/search` answers in 0.1 to 0.5 seconds, with 1 or 2 kB for each record.
- Nothing found is `{"resultCount":0,"status":"OK"}`, without `records`.
- "All" has what museums and archives have too. `sector_str_mv:"0/lib/"` keeps to libraries. For "rautatieasema" that leaves 4,839 of 33,322 hits: most of the others are pictures.
- Finna joins the records of one edition from many libraries, and gives one of them. `dedupIds` has all of their ids, only in a search. With a library's filter, the record is that library's own.
- `oclc` of a record tells that a part of it comes from OCLC. It was empty in all that have been seen, so its form is a guess.
- `lookfor` understands operators and names of fields, such as `id:"…"`.

## One title

- `/v1/record` with an id that isn't there answers 400, "Error loading record". Probably also when Finna can't look, so an answer never says that there's no such title.
- `buildings` of a record has only its own library, with its branches. The others come from a search: `local_ids_str_mv:"<id>"` with `facet[]=building` and `limit=0` gives the names of all the libraries whose records are joined with it, 47 at most so far, in one answer of 9 kB. For a record that isn't joined with another it finds nothing.
- `presenters` is an empty list or an object. An item of `series` is an object with `name` and `additional`. `isbns` can hold other words ("kovakantinen"). `authors` mixes up who did what, so `nonPresenterAuthors` and `presenters` are used.
- Nothing in it tells whether a copy is on the shelf now. Only the title's page does.
- Not known: how many libraries Finna misses because their records differ.

## The public server

`src/public/own.ts` has its limits, and why. Finna is asked at most 240 times an hour for everybody, one request at a time, and never within half a second of the last one. A search is one request and a title two. When the first fails, there's one more, `plain`, to see whether that came from the words.

- `api.finna.fi` is behind Cloudflare, whose firewall can answer 403. A guess: also because of the words that somebody looks for. So one refusal mustn't close Finna for everybody, unless `plain` is refused too.
- It keeps to libraries. With museums and archives, most of what a common word finds would be pictures, which it can't show, and its two tools are about books. When nothing is found, it says that finna.fi searches the rest.
- An answer stays in memory for up to 10 minutes, and only for the internet address that asked, or for its network (64 bits) when that's an IPv6 one, because a search can be private: with one memory for everybody, a stranger could try words and see which had been searched for. Compared with one memory for everybody and for an hour, each question that somebody else has just asked costs its one or two requests again. An estimate for a busy hour with 150 questions, which are about 225 requests: when one question in ten is such a one, 22 of those could have been saved. It never comes to more than 240 an hour, or 5,760 a day.
