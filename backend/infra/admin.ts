// Llave para ver la lista de pitches (/pitch/lista). Se genera una vez y no cambia entre deploys.
export const adminKey = new random.RandomString("AdminKey", { length: 32, special: false });

export const adminKeyLink = new sst.Linkable("AdminKey", {
  properties: { value: adminKey.result },
});
