import { NextFunction, Request, Response, Router } from "express";
import { requireAuth } from "./middleware";
import { favoriteRoom, listFavorites, unfavoriteRoom } from "./favorites";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const handle = (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export const favoritesRouter = Router();

favoritesRouter.use(requireAuth);

favoritesRouter.get("/", handle(async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  res.status(200).json(await listFavorites(req.user.id));
}));

favoritesRouter.post("/:roomId", handle(async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (!UUID.test(req.params.roomId)) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  if (!(await favoriteRoom(req.user.id, req.params.roomId))) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.status(204).end();
}));

favoritesRouter.delete("/:roomId", handle(async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (!UUID.test(req.params.roomId)) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  await unfavoriteRoom(req.user.id, req.params.roomId);
  res.status(204).end();
}));
