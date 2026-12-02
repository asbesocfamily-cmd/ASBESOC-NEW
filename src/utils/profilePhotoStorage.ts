const DATABASE_NAME = "asbesoc-browser-storage";
const DATABASE_VERSION = 1;
const PHOTO_STORE = "profilePhotos";

type StoredPhoto = {
  uid: string;
  photo: Blob;
  updatedAt: number;
};

function openPhotoDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("This browser does not support persistent photo storage."));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(PHOTO_STORE)) {
        database.createObjectStore(PHOTO_STORE, { keyPath: "uid" });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => {
      reject(request.error || new Error("Could not open browser photo storage."));
    };

    request.onblocked = () => {
      reject(new Error("Browser photo storage is busy. Close other ASBESOC tabs and try again."));
    };
  });
}

export async function saveLocalProfilePhoto(
  uid: string,
  photo: Blob,
): Promise<void> {
  const database = await openPhotoDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, "readwrite");

    const record: StoredPhoto = {
      uid,
      photo,
      updatedAt: Date.now(),
    };

    transaction.objectStore(PHOTO_STORE).put(record);

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };

    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error("Could not save your photo in this browser."));
    };

    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error("Photo saving was interrupted."));
    };
  });
}

export async function getLocalProfilePhoto(
  uid: string,
): Promise<Blob | null> {
  const database = await openPhotoDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, "readonly");
    const request = transaction.objectStore(PHOTO_STORE).get(uid);

    let photo: Blob | null = null;

    request.onsuccess = () => {
      const record = request.result as StoredPhoto | undefined;
      photo = record?.photo instanceof Blob ? record.photo : null;
    };

    transaction.oncomplete = () => {
      database.close();
      resolve(photo);
    };

    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error("Could not load your saved photo."));
    };

    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error("Photo loading was interrupted."));
    };
  });
}