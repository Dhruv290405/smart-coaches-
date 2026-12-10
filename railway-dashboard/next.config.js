/** @type {import('next').NextConfig} */
module.exports = {
  // lets a test build go to another folder without touching a running server
  distDir: process.env.NEXT_DIST_DIR || '.next',
};
