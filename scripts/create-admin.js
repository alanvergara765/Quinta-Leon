'use strict';
/**
 * Crea un usuario del panel o cambia la contraseña de uno existente.
 * Si la base no tiene ningún usuario, el que se crea queda como CUENTA PRINCIPAL (propietario).
 * Si ya hay usuarios, el nuevo es un usuario adicional (la cuenta principal se asigna con `npm run owner`).
 * Usa la base indicada en el .env (o Turso si están TURSO_DATABASE_URL y TURSO_AUTH_TOKEN).
 * Uso interactivo:   npm run create-admin
 * Uso no interactivo: npm run create-admin -- --user propietario --name "Nombre" --password "Clave123segura"
 */
const readline = require('readline');
const dbm = require('../server/db');
const auth = require('../server/auth');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function ask(rl, question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    if (!hidden) return rl.question(question, (a) => resolve(a.trim()));
    const out = rl.output;
    const write = out.write.bind(out);
    out.write = (s) => (s.includes(question) ? write(s) : write(''));
    rl.question(question, (a) => { out.write = write; write('\n'); resolve(a); });
  });
}

(async () => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  try {
    const username = arg('user') || await ask(rl, 'Nombre de usuario: ');
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username || '')) throw new Error('Usuario inválido (3 a 40 caracteres: letras, números, . _ -).');
    const db = dbm.get();
    await dbm.whenReady();
    const existing = await db.get('SELECT id FROM users WHERE username = ?', username);
    const fullName = existing ? null : (arg('name') || await ask(rl, 'Nombre completo: ') || 'Administrador');
    const password = arg('password') || await ask(rl, 'Contraseña (mín. 10 caracteres, letras y números): ', { hidden: true });
    const weak = auth.checkPasswordStrength(password);
    if (weak) throw new Error(weak);
    if (!arg('password')) {
      const again = await ask(rl, 'Repetir contraseña: ', { hidden: true });
      if (again !== password) throw new Error('Las contraseñas no coinciden.');
    }
    if (existing) {
      await db.run('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?', await auth.hashPassword(password), existing.id);
      await db.run('DELETE FROM sessions WHERE user_id = ?', existing.id);
      console.log(`✔ Contraseña actualizada para "${username}".`);
    } else {
      const hash = await auth.hashPassword(password);
      const { n } = await db.get('SELECT COUNT(*) AS n FROM users');
      if (n === 0) {
        const id = await dbm.createFirstOwner(db, username, fullName, hash, 'instalación inicial (npm run create-admin)');
        console.log(`✔ Usuario "${username}" creado como cuenta principal (ID ${id}).`);
      } else {
        await db.run("INSERT INTO users (username, full_name, password_hash, permissions) VALUES (?, ?, ?, 'create,edit')", username, fullName, hash);
        console.log(`✔ Usuario "${username}" creado como usuario adicional.`);
      }
    }
  } catch (e) {
    console.error(`✘ ${e.message}`);
    process.exitCode = 1;
  } finally {
    rl.close();
    dbm.get().close();
  }
})();
