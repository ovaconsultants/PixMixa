import { adjust } from "./pixels";
self.onmessage = ({ data: { id, d, soft, settings } }) => {
  adjust(d, soft, settings);
  self.postMessage({ id, d }, [d.buffer]);
};
