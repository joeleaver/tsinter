function m(d) { return { ...d, ...{ r: /x/ } }; }
console.log("before");
console.log(m({ a: 1 }).r instanceof RegExp);
