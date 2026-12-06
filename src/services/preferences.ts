// frontend-only preferences (the backend has no field for these), kept in localStorage
const START_ON_ADD_KEY = "app.startDownloadingOnAdd";

export const getStartDownloadingOnAdd = (): boolean => {
  try {
     return localStorage.getItem(START_ON_ADD_KEY) !== "false"; 
    } catch { 
      return true; 
    }
};

const HOVER_CARD_KEY = "app.showHoverCard";

// info card that follows the mouse over the torrent rows (on by default)
export const getShowHoverCard = (): boolean => {
  try {
    return localStorage.getItem(HOVER_CARD_KEY) !== "false";
  } catch {
    return true;
  }
};

export const setShowHoverCard = (value: boolean): void => {
  try {
    localStorage.setItem(HOVER_CARD_KEY, String(value));
  } catch {
    /* ignore */
  }
};

export const setStartDownloadingOnAdd = (value: boolean): void => {
  try { 
    localStorage.setItem(START_ON_ADD_KEY, String(value));
  } catch {
     /* ignore */ 
  }
};
