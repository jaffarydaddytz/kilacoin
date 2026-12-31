import bcrypt from "bcrypt";
import {
  findUserByEmail,
  createUser,
  createSession,
  revokeSession
} from "./auth.repository.js";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";

//Register user service
export const registerUser = async (user) => {
  // Validate request data
  if (!user || typeof user !== "object" || Array.isArray(user)) {
    throw new Error("Invalid registration data");
  }

  //extract fields from request body
  const { first_name, last_name, email, phone_number, password } = user;

  //validate required fields
  if (
    typeof first_name !== "string" ||
    !first_name.trim() ||
    typeof last_name !== "string" ||
    !last_name.trim() ||
    typeof email !== "string" ||
    !email.trim() ||
    typeof password !== "string" ||
    !password.trim()
  ) {
    throw new Error("First name, last name, email and password are required");
  }

  //Normalize email
  const normalizedEmail = email.trim().toLowerCase();

  //validate email format
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailPattern.test(normalizedEmail)) {
    const error = new Error("Invalid email address");
    error.statusCode = 400;
    throw error;
  }

  // Validate field lengths
  if (
    first_name.trim().length > 100 ||
    last_name.trim().length > 100 ||
    normalizedEmail.length > 255
  ) {
    throw new Error("Field length exceeded");
  }

  // Validate optional phone number
  if (
    phone_number != null &&
    (typeof phone_number !== "string" || phone_number.trim().length > 30)
  ) {
    throw new Error("Invalid phone number");
  }

  // Validate password length
  if (password.length < 8) {
    throw new Error("Password must contain at least 8 characters");
  }

  if (Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Password exceeds maximum supported length");
  }

  // Check whether email already exists
  const existingUser = await findUserByEmail(normalizedEmail);

  if (existingUser) {
    const error = new Error("Email already registered");
    error.statusCode = 409;
    throw error;
  }

  // Hash password
  const passwordHash = await bcrypt.hash(
    password,
    Number(process.env.BCRYPT_ROUNDS || 12),
  );

  // Prepare user data
  const userData = {
    first_name: first_name.trim(),
    last_name: last_name.trim(),
    email: normalizedEmail,
    phone_number: phone_number?.trim() || null,
    password_hash: passwordHash,
  };

  // Call repository
  const createdUser = await createUser(userData);

  return createdUser;
};

//Authenticate login credentials
export const loginUser = async (credentials) => {
  //extract login credentials
  const { email, password } = credentials || {};

  //validate required fields
  if (
    typeof email !== "string" ||
    !email.trim() ||
    typeof password !== "string" ||
    !password.trim()
  ) {
    const error = new Error("Email and password are required");
    error.statusCode = 400;
    throw error;
  }

  //normalize email address
  const normalizedEmail = email.trim().toLowerCase();

  //Retrieve user from the database
  const user = await findUserByEmail(normalizedEmail);

  //check wether the user exists
  if (!user) {
    const error = new Error("Invalid email or password");
    error.statusCode = 401;
    throw error;
  }

  //verify the supplied password
  const passwordMatches =
    Buffer.byteLength(password, "utf8") <= 72 &&
    (await bcrypt.compare(password, user.password_hash));

  if (!passwordMatches) {
    const error = new Error("Invalid email or password");
    error.statusCode = 401;
    throw error;
  }

  // Verify account status
  if (user.status !== "ACTIVE") {
    const error = new Error("Account is not active");
    error.statusCode = 403;
    throw error;
  }

  // Generate a unique token identifier
  const tokenId = randomUUID();

  // Generate authentication token
  const token = jwt.sign(
    {
      sub: user.id,
      jti: tokenId,
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: process.env.JWT_EXPIRES_IN,
    },
  );

  // Determine token expiration date
  const decodedToken = jwt.decode(token);
  const expiresAt = new Date(decodedToken.exp * 1000);

  // Create authentication session
  await createSession({
    password_hash: user.password_hash,
    user_id: user.id,
    token_id: tokenId,
    expires_at: expiresAt,
  });

  // Return token and safe user information
  return {
    token,
    expires_at: expiresAt,
    user: {
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      email: user.email,
      phone_number: user.phone_number,
      status: user.status,
    },
  };
};


//Logout the authenticated user
export const logoutUser = async (sessionId, userId)=>{
    //revoke the current authentication session
    await revokeSession(sessionId, userId);
}
