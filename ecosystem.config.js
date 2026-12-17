module.exports = {
  apps: [
    {
      name: 'smart-restaurant-cloud',
      script: './dist-cloud/cloud-server.cjs',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
        HOST: '0.0.0.0',
        SROS_CLOUD_DB_FILE: './.data/cloud/smart-cloud.db',
        SROS_TRUST_PROXY: 'true',
      },
    },
  ],
};
