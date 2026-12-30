// What a computer says to the iPhone app as long as somebody has to sign in: `signIn`, the address of its account service. The daemon says it itself
// since "The iPhone app hears where to sign in, as long as somebody has to". Where that is in, this does nothing and can go.
import { Cloud } from "../../lib/cloud/cloud.mjs";

const { forPhone } = Cloud.prototype;
Cloud.prototype.forPhone = function () {
  return { ...(this.signedOut && this.ended !== "over" && { signIn: this.account.url }), ...forPhone.call(this) };
};
