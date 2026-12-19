// Reads monthly archive files back out of S3 (written there by the ArchiveToS3
// Lambda) for tables whose old rows have been (or will be) deleted from RDS.
const zlib = require('zlib');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');

const REGION = process.env.AWS_REGION || 'ap-south-1';
const BUCKET = process.env.S3_ARCHIVE_BUCKET;
const s3 = new S3Client({ region: REGION });

const ARCHIVED_TABLES = [
  'bpc_pressure',
  'event_publish',
  'brake_fault_event',
  'bad_odour_data',
  'railway_acp_data',
  'hams_data',
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // `${table}:${month}` -> { rows, fetchedAt }

function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function isNoSuchKey(error) {
  return error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404;
}

// Returns the archived rows for one table/month, or [] if that month was never
// archived (e.g. not reached yet, or the table had 0 rows that month).
async function fetchArchivedMonth(table, month) {
  if (!BUCKET) throw new Error('S3_ARCHIVE_BUCKET is not configured');
  if (!ARCHIVED_TABLES.includes(table)) throw new Error(`"${table}" is not an archived table`);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('month must be in YYYY-MM format');

  const cacheKey = `${table}:${month}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.rows;
  }

  const key = `archive/${table}/${month}.json.gz`;
  let body;
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    body = await streamToBuffer(result.Body);
  } catch (error) {
    if (isNoSuchKey(error)) return [];
    throw error;
  }

  const rows = JSON.parse(zlib.gunzipSync(body).toString('utf8'));
  cache.set(cacheKey, { rows, fetchedAt: Date.now() });
  return rows;
}

module.exports = { fetchArchivedMonth, ARCHIVED_TABLES };
