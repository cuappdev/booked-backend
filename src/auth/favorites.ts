import { AppDataSource } from "../data-source";
import { Room } from "../models/Room";

export async function listFavorites(userId: string): Promise<Room[]> {
  return Room.createQueryBuilder("room")
    .innerJoin("room.favoritedBy", "user", "user.id = :userId", { userId })
    .leftJoinAndSelect("room.library", "library")
    .orderBy("room.title", "ASC")
    .addOrderBy("room.id", "ASC")
    .getMany();
}

export async function favoriteRoom(userId: string, roomId: string): Promise<boolean> {
  const room = await Room.findOneBy({ id: roomId });
  if (!room) {
    return false;
  }

  await AppDataSource.query(
    `INSERT INTO "user_favorites_rooms" ("userId", "roomId")
     VALUES ($1, $2)
     ON CONFLICT ("userId", "roomId") DO NOTHING`,
    [userId, roomId]
  );
  return true;
}

export async function unfavoriteRoom(userId: string, roomId: string): Promise<void> {
  await AppDataSource.query(
    `DELETE FROM "user_favorites_rooms" WHERE "userId" = $1 AND "roomId" = $2`,
    [userId, roomId]
  );
}
