/**
 * Changes the role of a user. Registration always creates a "cliente", so the first
 * administrator is named here, by whoever runs the server.
 *
 *   npm run user:role -- someone@example.com admin          (development)
 *   node dist/database/set-user-role.js someone@example.com admin   (production image)
 */
import dataSource from '../config/typeorm.config';
import { UserRole } from '../modules/users/entities/user.entity';

async function setUserRole(): Promise<void> {
  const [email, role] = process.argv.slice(2);
  const roles = Object.values(UserRole);
  if (!email || !roles.includes(role as UserRole)) {
    throw new Error(`Use: npm run user:role -- <email> <${roles.join('|')}>`);
  }
  await dataSource.initialize();
  try {
    const [, changed] = await dataSource.query(
      'UPDATE users SET role = $1 WHERE email = $2',
      [role, email],
    );
    if (!changed) throw new Error('There is no user with that email');
    console.log(`✓ The user is now "${role}"`);
  } finally {
    await dataSource.destroy();
  }
}

setUserRole().catch((error: Error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
