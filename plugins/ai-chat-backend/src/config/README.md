# `config`

Reads and checks `aiChat.*`, one file for each section; `index.ts` puts the sections together. A wrong value stops the backend with an `InputError` that names the key. It may import `application` and `domain` for the types and the defaults; it does not import `adapters`. The checks that more than one section needs are in `readers.ts`.
