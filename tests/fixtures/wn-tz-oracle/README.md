# wn-tz-oracle

`oracle.c` is the driver `tests/harness/wasmnative-tzfile.test.ts` builds
against the wasm-native runner's zone reader (see its header).

`plain/` and `right/` are three zones from tzdata 2026f (Ubuntu's
`tzdata` 2026f-0ubuntu0.26.04.1, `/usr/share/zoneinfo` and
`/usr/share/zoneinfo/right`; tzdata is in the public domain): the same
zones without and with leap seconds, so the leap-second row has files to
read on machines whose tzdata ships no `right/` directory. Chicago and
London have DST transitions on whole hours, Lord Howe on half hours with a
half-hour DST.

`plain/Europe/Dublin` is from the same `tzdata` package, in the main data
format: Irish Standard Time is the standard time there and GMT a negative
DST, so the C library's standard offset is +01:00 where ICU's (which reads
the rearguard format) is 0. `wasmnative-tzhost.test.ts` reads it under the
name `Eire`, which ICU keeps only when the two agree.

`right-expiring/America/Chicago` is the same zone from Ubuntu 24.04's
`tzdata-legacy` 2026f-0ubuntu0.24.04.1: its zic ends a leap-second file
at the leap-second table's expiry (2027-06-28) with an empty footer, so the
file says nothing past that, where its plain twin goes on with the rules.
