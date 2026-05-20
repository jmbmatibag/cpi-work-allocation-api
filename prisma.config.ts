import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 6.x still reads `url` from schema.prisma; this file exists so the
// CLI picks up the .env file when invoked outside of the npm scripts context.
export default defineConfig({
  schema: './prisma/schema.prisma',
});
