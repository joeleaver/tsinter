/* The options of Node v24 that are allowed in NODE_OPTIONS and take the next
 * word as their value when none follows a "=". Node stops reading at the first
 * word that is neither an option nor such a value, so whether a later option
 * counts depends on this list (warn-settings.ts, nodeOptions).
 *
 * emit-warning-options.test.ts compares it with Node's own list. An option
 * that is not here takes no value; one that Node doesn't know either makes
 * Node refuse to start, so there is no answer to match. */
const words = (list: string): readonly string[] => list.trim().split(/\s+/);

export const NODE_OPTIONS_WITH_VALUE: readonly string[] = [
  ...words(`
    --allow-fs-read --allow-fs-write --conditions --cpu-prof-dir --cpu-prof-interval --cpu-prof-name
    --diagnostic-dir --disable-proto --disable-warning --dns-result-order --experimental-loader
    --heap-prof-dir --heap-prof-interval --heap-prof-name --heapsnapshot-near-heap-limit
    --heapsnapshot-signal --icu-data-dir --import --input-type --inspect-port --inspect-publish-uid
    --localstorage-file --max-http-header-size --max-old-space-size-percentage
    --network-family-autoselection-attempt-timeout --openssl-config --redirect-warnings --report-dir
    --report-filename --report-signal --require --secure-heap --secure-heap-min --snapshot-blob
    --stack-trace-limit --test-coverage-branches --test-coverage-exclude --test-coverage-functions
    --test-coverage-include --test-coverage-lines --test-global-setup --test-isolation
    --test-name-pattern --test-random-seed --test-reporter --test-reporter-destination
    --test-rerun-failures --test-shard --test-skip-pattern --title --tls-cipher-list --tls-keylog
    --trace-event-categories --trace-event-file-pattern --trace-require-module
    --unhandled-rejections --use-largepages --v8-pool-size --watch-kill-signal --watch-path`),
  // Other names of options above.
  ...words(`-C -r --debug-port --experimental-test-isolation --loader --report-directory`),
];
