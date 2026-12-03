import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

const genders = new Set(['female','male','nonbinary','prefer-not-to-say']);
const usernamePattern = /^[a-z0-9_]{3,24}$/i;
export const sessionKey = token => createHash('sha256').update(token).digest('hex');
const hash = (password,salt) => scryptSync(password,salt,64);
const dummySalt = randomBytes(16).toString('hex');

export function adultOn(birthDate, now) {
  if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  const birth = new Date(birthDate);
  if (!Number.isFinite(+birth) || birth.toISOString().slice(0,10) !== birthDate) return false;
  const today = new Date(now);
  const age = today.getUTCFullYear() - birth.getUTCFullYear();
  return age > 18 || (age === 18 && birthDate.slice(5) <= today.toISOString().slice(5,10));
}

function validateProfile(state, body, user) {
  const name = typeof body.username === 'string' ? body.username.trim() : '';
  if (!usernamePattern.test(name)) throw new Error('Use 3–24 letters, numbers, or underscores for your username.');
  const key = name.toLowerCase();
  if (Object.values(state.users).some(other => other !== user && other.account && other.name.toLowerCase() === key)) {
    throw new Error('That username is already taken.');
  }
  if (!genders.has(body.gender)) throw new Error('Select a gender option.');
  if (Number.isInteger(body.avatar) && body.avatar >= 0 && body.avatar < 10) {
    return {name, gender:body.gender, avatar:body.avatar, photo:null, photoVersion:null};
  }
  if (body.avatar === 'photo' && body.photo === undefined && user?.photo) {
    return {name, gender:body.gender, avatar:'photo', photo:user.photo, photoVersion:user.photoVersion};
  }
  if (body.avatar === 'photo' && typeof body.photo === 'string' && body.photo.length <= 96000 &&
      /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(body.photo) && Buffer.from(body.photo,'base64').subarray(-2).equals(Buffer.from([255,217]))) {
    return {name, gender:body.gender, avatar:'photo', photo:body.photo, photoVersion:randomUUID()};
  }
  throw new Error('Choose a preset avatar or upload a valid photo.');
}

export function register(state, guest, body, now, week) {
  if (!adultOn(body.birthDate,now)) throw new Error('Enter a valid date of birth. You must be 18 or older to play.');
  if (typeof body.password !== 'string' || body.password.length < 10 || body.password.length > 128) {
    throw new Error('Use a password with 10–128 characters.');
  }
  const profile = validateProfile(state,body,guest);
  const salt = randomBytes(16).toString('hex');
  const account = {salt, password:hash(body.password,salt).toString('hex')};
  const user = guest || {id:randomUUID(), coins:2500, spins:0, week};
  Object.assign(user,profile,{account});
  state.users[user.id] = user;
  return user;
}

export function signIn(state, body) {
  const key = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const user = Object.values(state.users).find(candidate => candidate.account && candidate.name.toLowerCase() === key);
  const password = typeof body.password === 'string' && body.password.length <= 128 ? body.password : '';
  const expected = user ? Buffer.from(user.account.password,'hex') : Buffer.alloc(64);
  if (!timingSafeEqual(hash(password,user?.account.salt ?? dummySalt),expected) || !user) {
    throw new Error('Username or password is incorrect.');
  }
  return user;
}

export function updateProfile(state, user, body) {
  Object.assign(user,validateProfile(state,body,user));
}

export function publicAvatar(user) {
  return user.photo
    ? '/avatar/' + encodeURIComponent(user.name) + '?v=' + user.photoVersion
    : user.avatar ?? 0;
}
