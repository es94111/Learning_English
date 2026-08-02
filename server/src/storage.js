import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

function makeClient(config, endpoint) {
  return new S3Client({
    region: config.region,
    endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

export function createStorage(config) {
  const client = makeClient(config, config.endpoint);
  const publicClient = config.publicEndpoint
    ? makeClient(config, config.publicEndpoint)
    : null;

  return {
    async ensureBucket() {
      try {
        await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
      } catch (error) {
        const code = error?.$metadata?.httpStatusCode;
        if (code !== 404 && error?.name !== 'NotFound') throw error;
        await client.send(
          new CreateBucketCommand({
            Bucket: config.bucket,
            ...(config.region === 'us-east-1'
              ? {}
              : {
                  CreateBucketConfiguration: {
                    LocationConstraint: config.region,
                  },
                }),
          }),
        );
      }
    },

    async ready() {
      await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
    },

    async put(key, body, contentType, metadata = {}) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
          Metadata: metadata,
        }),
      );
    },

    async get(key) {
      return client.send(
        new GetObjectCommand({ Bucket: config.bucket, Key: key }),
      );
    },

    async delete(key) {
      await client.send(
        new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
      );
    },

    async createDownloadUrl(key) {
      if (!publicClient) {
        throw new Error('S3_PUBLIC_ENDPOINT is not configured');
      }
      return getSignedUrl(
        publicClient,
        new GetObjectCommand({ Bucket: config.bucket, Key: key }),
        { expiresIn: config.presignTtlSeconds },
      );
    },
  };
}
