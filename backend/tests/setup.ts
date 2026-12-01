// src/tests/setup.ts
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import { UserModel } from "../src/models/user.model";

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

// Tests mint JWTs for this user id; requireAuth also checks the account exists and is active
beforeEach(async () => {
  await UserModel.create({
    _id: "507f1f77bcf86cd799439011",
    name: "Test Staff",
    email: "test-staff@example.com",
    password: "x",
    role: "admin",
  });
});

afterEach(async () => {
  const { collections } = mongoose.connection;
  for (const key in collections) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});
