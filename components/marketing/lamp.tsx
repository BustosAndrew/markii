import Image from "next/image";
import Cherry from "./milo-cherry.webp";
import Olive from "./milo-olive.webp";
import Ink from "./milo-ink.webp";

const photos = { Cherry, Olive, Ink };
export type LampFinish = keyof typeof photos;

export function Lamp({ finish, thumbnail = false }: { finish: LampFinish; thumbnail?: boolean }) {
  return (
    <Image
      src={photos[finish]}
      width={1080}
      height={720}
      unoptimized
      loading={thumbnail ? "lazy" : "eager"}
      alt={thumbnail ? "" : `Milo table lamp in ${finish} with an angled metal shade and brass hinge`}
      className="block h-full w-full object-cover"
    />
  );
}
