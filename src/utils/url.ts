export type SearchParamsObj = {
  [key: string]: string | number | boolean | string[] | number[] | boolean[];
};

export const toURLSearchParams = <T extends SearchParamsObj>(obj: T) => {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(obj)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        params.append(key, item.toString());
      }
    } else {
      params.append(key, value.toString());
    }
  }

  return params;
};
