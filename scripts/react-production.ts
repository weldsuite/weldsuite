/**
 * React's production build for `pnpm rust:emails`, imported before anything
 * loads React. The development build tags every render for async stack traces
 * (`console.createTask`); over the export's hundreds of thousands of renders
 * that makes Node crash now and then (a segfault, or "'run' called with
 * illegal receiver"). The markup is the same in both builds.
 */
process.env.NODE_ENV = 'production';
